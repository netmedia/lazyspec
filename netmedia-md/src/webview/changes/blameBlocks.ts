// Maps visual blocks to their exact source line ranges and summarizes their surviving blame.
import type { MarkdownToken } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { LineAuthor } from '../../protocol';
import { splitFrontmatter } from '../markdown/markdown';

export interface BlameBlock {
  from: number;
  to: number;
  anchor: number;
  lines: { from: number; to: number };
}
export interface BlockAuthors { latest: LineAuthor; first?: LineAuthor; commits?: LineAuthor[] }

const count = (text: string) => (text.match(/\n/g) ?? []).length;
const listTypes = new Set(['bulletList', 'orderedList', 'taskList']);
const isEmpty = (node: PMNode) => node.type.name === 'paragraph' && !node.content.size;
type Lexer = (source: string) => MarkdownToken[];

function firstTextblock(node: PMNode, pos: number): number | undefined {
  if (node.isTextblock) return pos + 1;
  let anchor: number | undefined;
  node.forEach((child, offset) => { anchor ??= firstTextblock(child, pos + offset + 1); });
  return anchor;
}

export function blameBlocks(doc: PMNode, source: string, projection: { body: string; starts: number[] }, lex: Lexer): BlameBlock[] {
  const { frontmatter, body } = splitFrontmatter(source);
  const text = body.replace(/\r\n/g, '\n');
  const prefix = count(frontmatter) + 1;
  const blocks: BlameBlock[] = [];
  const add = (node: PMNode, pos: number, raw: string, line: number) => {
    const anchor = firstTextblock(node, pos);
    if (anchor !== undefined && raw.trim() && !isEmpty(node)) {
      blocks.push({ from: pos, to: pos + node.nodeSize, anchor,
        lines: { from: line, to: line + count(raw.trimEnd()) } });
    }
  };

  // Match source list markers with the list's actual children. Marked's task-item
  // tokens omit raw text, so fall back to same-indent markers for those lists.
  function listItems(raw: string, size: number): string[] {
    const tokens = lex(raw).filter(t => t.type !== 'space');
    const items = tokens.flatMap(t => t.items ?? []);
    if (items.length === size && items.every(t => t.raw)) return items.map(t => t.raw!);
    const lines = raw.split('\n');
    const marker = /^(\s*)(?:[-+*]|\d{1,9}[.)])[ \t]+/;
    const indent = marker.exec(lines[0])?.[1].length;
    const indices = lines.flatMap((row, i) => marker.exec(row)?.[1].length === indent && indent !== undefined ? [i] : []);
    return indices.length === size ? indices.map((i, j) => lines.slice(i, indices[j + 1]).join('\n') + (j + 1 < size ? '\n' : '')) : [];
  }

  function list(nodes: { node: PMNode; pos: number }[], raw: string, line: number) {
    const children = nodes.flatMap(({ node, pos }) => {
      const result: { node: PMNode; pos: number }[] = [];
      node.forEach((item, offset) => result.push({ node: item, pos: pos + offset + 1 }));
      return result;
    });
    const items = listItems(raw, children.length);
    let at = line;
    children.forEach(({ node, pos }, i) => {
      const item = items[i];
      if (item === undefined) return;
      add(node, pos, item, at);
      const marker = /^(\s*(?:[-+*]|\d{1,9}[.)])[ \t]+)(?:\[[ xX]\][ \t]+)?/.exec(item);
      if (marker) {
        const width = marker[1].length;
        const rows = item.split('\n');
        const unindented = [rows[0].slice(marker[0].length), ...rows.slice(1).map(row => row.replace(new RegExp('^ {0,' + width + '}'), ''))].join('\n');
        nested(node, pos, unindented, at, true);
      }
      at += count(item) + (item.endsWith('\n') ? 0 : 1);
    });
  }

  function nested(parent: PMNode, pos: number, raw: string, line: number, inItem = false) {
    const tokens = lex(raw);
    const parts: { raw: string; line: number }[] = [];
    let at = line;
    for (const token of tokens) {
      const value = token.raw ?? '';
      if (token.type !== 'space') parts.push({ raw: value, line: at });
      at += count(value);
    }
    const children: { node: PMNode; pos: number }[] = [];
    parent.forEach((node, offset) => { if (!isEmpty(node)) children.push({ node, pos: pos + offset + 1 }); });
    // Only descend when the token boundaries can be paired with visual children.
    if (children.length !== parts.length) return;
    children.forEach(({ node, pos: childPos }, i) => {
      if (inItem && i === 0 && node.type.name === 'paragraph') return; // shares the list marker's source line
      visit(node, childPos, parts[i].raw, parts[i].line);
    });
  }

  function visit(node: PMNode, pos: number, raw: string, line: number) {
    if (listTypes.has(node.type.name)) return list([{ node, pos }], raw, line);
    if (node.type.name === 'table') {
      const rows = raw.trimEnd().split('\n');
      node.forEach((row, offset, i) => {
        const index = i === 0 ? 0 : i + 1;
        if (rows[index] !== undefined) add(row, pos + offset + 1, i === 0 ? rows.slice(0, 2).join('\n') : rows[index], line + index);
      });
    } else if (node.type.name === 'blockquote') {
      nested(node, pos, raw.replace(/^ {0,3}>[ \t]?/gm, ''), line);
    } else if (node.isTextblock) add(node, pos, raw, line);
  }

  // composeBody provides exact offsets (including leading spaces and frontmatter
  // excluded). Adjacent lists may share a source group; blank editor paragraphs do too.
  const groups = new Map<number, { node: PMNode; pos: number }[]>();
  doc.forEach((node, pos, i) => {
    if (isEmpty(node)) return;
    const start = projection.starts[i];
    if (start === undefined || start >= projection.body.length) return;
    const group = groups.get(start) ?? [];
    group.push({ node, pos }); groups.set(start, group);
  });
  // The incremental serializer may normalize an original list/table. In that
  // case offsets belong to different bytes; walk the original lexer tokens instead.
  if (projection.body !== text) {
    const nodes = [...groups.values()].flat();
    let cursor = 0, index = 0, line = prefix;
    for (const token of lex(text)) {
      const raw = token.raw ?? '';
      const start = text.indexOf(raw, cursor);
      if (start < 0 || text.slice(cursor, start).trim()) break;
      line += count(text.slice(cursor, start));
      cursor = start + raw.length;
      if (token.type !== 'space' && raw.trim()) {
        const entry = nodes[index];
        if (!entry) break;
        if (token.items && listTypes.has(entry.node.type.name)) {
          const group: typeof nodes = [];
          let size = 0;
          while (index < nodes.length && listTypes.has(nodes[index].node.type.name) && size < token.items.length) {
            const next = nodes[index++];
            group.push(next); size += next.node.childCount;
          }
          if (size !== token.items.length) break;
          list(group, raw, line);
        } else {
          const type = entry.node.type.name;
          if (listTypes.has(type) || (type === 'table' && token.type !== 'table') ||
              (type === 'blockquote' && token.type !== 'blockquote') ||
              (type === 'heading' && token.type !== 'heading') ||
              (type === 'codeBlock' && token.type !== 'code')) break;
          visit(entry.node, entry.pos, raw, line);
          index++;
        }
      }
      line += count(raw);
    }
    return blocks;
  }
  const offsets = [...groups.keys()];
  let cursor = 0, line = prefix;
  offsets.forEach((start, i) => {
    line += count(text.slice(cursor, start)); cursor = start;
    const raw = text.slice(start, offsets[i + 1]).trimEnd();
    const group = groups.get(start)!;
    if (group.every(({ node }) => listTypes.has(node.type.name))) list(group, raw, line);
    else if (group.length === 1) visit(group[0].node, group[0].pos, raw, line);
  });
  return blocks;
}

export function blockAt(blocks: BlameBlock[], pos: number): BlameBlock | undefined {
  let best: BlameBlock | undefined;
  for (const b of blocks) {
    if (b.from <= pos && pos < b.to && (!best || b.to - b.from < best.to - best.from)) best = b;
  }
  return best;
}

export function blockAuthors(block: BlameBlock, lines: LineAuthor[]): BlockAuthors | undefined {
  let latest: LineAuthor | undefined, first: LineAuthor | undefined;
  for (const author of lines) {
    if (author.line < block.lines.from || author.line > block.lines.to) continue;
    if (!author.commit || !latest || (latest.commit && author.date > latest.date)) latest = author;
    if (author.commit && (!first || author.date < first.date)) first = author;
  }
  return latest ? { latest, first } : undefined;
}

/** Unique commits, newest first; uncommitted lines take precedence over committed ones. */
export function selectionAuthors(target: BlameBlock, lines: LineAuthor[]): BlockAuthors | undefined {
  const authors = blockAuthors(target, lines);
  if (!authors) return;
  const commits = new Map<string, LineAuthor>();
  for (const author of lines) {
    if (author.line >= target.lines.from && author.line <= target.lines.to && author.commit)
      commits.set(author.commit, author);
  }
  return { latest: authors.latest, commits: [...commits.values()].sort((a, b) => Date.parse(b.date) - Date.parse(a.date)) };
}
