// Project markdown changes onto current ProseMirror positions and source lines.
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import { alignBlocks } from './blockAlign';
import { composeBody, docFromJSON, parse, serialize, sourceMap, splitFrontmatter } from '../markdown/markdown';
import { setRefDefs } from '../markdown/nodes/links';
import { parseProps } from '../props/yamlLines';
import type { Change, ChangeSet } from './types';
import { inlineText, textDiff } from './words';

type Lines = Change['lines'];
type Draft = Omit<Change, 'id'>;
export type Block = { node: PMNode; key: string; pos: number; md: string; lines: Lines };
type Pending = { change: Draft; key?: string };

const key = (node: PMNode) => JSON.stringify(node.toJSON());
const lineCount = (s: string) => (s.match(/\n/g) ?? []).length;
const markdown = (node: PMNode) => serialize({ type: 'doc', content: [node.toJSON()] }).trimEnd();
const listTypes = new Set(['bulletList', 'orderedList', 'taskList']);
const end = (b: Block) => b.pos + b.node.nodeSize;
const range = (b: Block) => ({ from: b.pos, to: end(b) });
const detail = (b: Block): Change['detail'] => {
  const type = b.node.type.name;
  if (type === 'heading') return 'heading';
  if (type === 'table') return 'table';
  if (type === 'codeBlock') return 'code';
  if (listTypes.has(type)) return 'list';
  return b.node.isTextblock ? 'text' : 'block';
};

export function blocks(doc: PMNode, body: string, prefix: number): Block[] {
  const map = sourceMap(body, doc);
  const composed = composeBody(doc, map);
  const entries = map.built?.entries ?? [];
  const offsets = new Map<PMNode, { from: number; to: number }>();
  for (const entry of entries) for (const node of entry.nodes) offsets.set(node, entry);
  const starts = [0];
  for (let i = 0; i < body.length; i++) if (body[i] === '\n') starts.push(i + 1);
  const line = (offset: number) => {
    let lo = 0, hi = starts.length;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >>> 1;
      if (starts[mid] <= offset) lo = mid;
      else hi = mid;
    }
    return prefix + lo + 1;
  };
  const result: Block[] = [];
  doc.forEach((node, pos, i) => {
    if (node.type.name === 'paragraph' && !node.content.size) return;
    const entry = offsets.get(node);
    const md = entry ? body.slice(entry.from, entry.to) : markdown(node);
    const from = line(entry?.from ?? composed.starts[i] ?? 0);
    result.push({ node, key: key(node), pos, md, lines: { from, to: from + lineCount(md) } });
  });
  return result;
}

export function children(block: Block, kind: 'table' | 'list' | 'cell'): Block[] {
  const out: Block[] = [];
  let line = block.lines.from;
  const source = block.md.split('\n');
  const markers: number[] = [];
  if (kind === 'list') {
    const marker = /^( *)(?:[-+*]|\d{1,9}[.)])[ \t]/;
    const indent = marker.exec(source[0])?.[1].length;
    source.forEach((text, i) => {
      if (indent !== undefined && marker.exec(text)?.[1].length === indent) markers.push(i);
    });
  }
  block.node.forEach((node, offset, i) => {
    if (kind === 'table' && i === 1) line++; // delimiter row
    if (kind === 'list' && markers.length === block.node.childCount) line = block.lines.from + markers[i];
    const md = kind === 'list'
      ? markers.length === block.node.childCount
        ? source.slice(markers[i], markers[i + 1]).join('\n').trimEnd()
        : markdown(block.node.copy(Fragment.from(node)))
      : kind === 'table' ? source[i === 0 ? 0 : i + 1] ?? node.textContent : node.textContent;
    const pos = block.pos + 1 + offset;
    const lines = { from: line, to: line + lineCount(md) };
    out.push({ node, key: key(node), pos, md, lines });
    if (kind !== 'cell') line = lines.to + 1;
  });
  return out;
}

function make(kind: Change['kind'], type: Change['detail'], fresh: Block | undefined, old: Block | undefined, anchor: number): Draft {
  const lines = fresh?.lines ?? old?.lines ?? { from: 1, to: 1 };
  return {
    kind, detail: type, ...(fresh ? range(fresh) : { from: anchor, to: anchor }),
    inserted: [], removed: [], lines,
    ...(old ? { baseLines: old.lines, removedMarkdown: old.md, removedNodes: [old.node.toJSON()] } : {}),
  };
}

function wholeInsert(change: Draft, node: PMNode, pos: number) {
  if (node.isTextblock) {
    if (node.content.size) change.inserted.push({ from: pos + 1, to: pos + 1 + node.content.size });
  } else if (node.isLeaf) change.inserted.push({ from: pos, to: pos + node.nodeSize });
  else node.forEach((child, offset) => wholeInsert(change, child, pos + 1 + offset));
}

function metadata(block: Block) {
  const result: { detail: 'image' | 'link'; value: string; label: string; from: number; to: number }[] = [];
  block.node.descendants((node, offset) => {
    const from = block.pos + 1 + offset;
    if (node.type.name === 'image') {
      result.push({ detail: 'image', value: String(node.attrs.src), label: String(node.attrs.alt ?? ''), from, to: from + node.nodeSize });
    }
    const link = node.marks.find((mark) => mark.type.name === 'link');
    if (link && node.isText) {
      const value = String(link.attrs.href);
      const tail = result.at(-1);
      if (tail?.detail === 'link' && tail.value === value && tail.to === from) {
        tail.to += node.nodeSize;
        tail.label += node.text;
      } else result.push({ detail: 'link', value, label: node.text ?? '', from, to: from + node.nodeSize });
    }
  });
  return result;
}

function changedText(old: Block, fresh: Block, type: Change['detail'], pending: Pending[], envelope = fresh, oldEnvelope = old) {
  const change = make('changed', type, envelope, oldEnvelope, envelope.pos);
  const before = inlineText(old.node), after = inlineText(fresh.node);
  Object.assign(change, textDiff(before, after, fresh.pos + 1, type === 'code'));
  let hasMetadata = false;
  const a = metadata(old), b = metadata(fresh);
  if (a.length === b.length) {
    b.forEach((item, i) => {
      const prev = a[i];
      if (prev.detail !== item.detail || prev.value === item.value || (item.detail === 'link' && prev.label !== item.label)) return;
      hasMetadata = true;
      pending.push({ change: { ...make('changed', item.detail, fresh, old, fresh.pos),
        from: item.from, to: item.to, inserted: [{ from: item.from, to: item.to }], note: prev.value, previousValue: prev.value, currentValue: item.value,
        ...(item.detail === 'image' ? { removedNodes: [old.node.nodeAt(prev.from - old.pos - 1)?.toJSON() ?? old.node.toJSON()] } : {}) } });
    });
  }
  if (change.inserted.length || change.removed.length || !hasMetadata) {
    if (!change.inserted.length && !change.removed.length) wholeInsert(change, fresh.node, fresh.pos);
    pending.push({ change });
  }
}

function paired(old: Block, fresh: Block, type: Change['detail'], pending: Pending[]) {
  if (old.node.type.name === fresh.node.type.name) {
    if (type === 'list' && listTypes.has(fresh.node.type.name)) {
      compare(children(old, 'list'), children(fresh, 'list'), end(fresh) - 1, pending, 'list');
      if (JSON.stringify(old.node.attrs) !== JSON.stringify(fresh.node.attrs)) pending.push({ change: make('changed', type, fresh, old, fresh.pos) });
      return;
    }
    if (fresh.node.type.name === 'table') {
      compare(children(old, 'table'), children(fresh, 'table'), end(fresh) - 1, pending, 'table');
      return;
    }
    if (fresh.node.type.name === 'tableRow') {
      compare(children(old, 'cell'), children(fresh, 'cell'), end(fresh) - 1, pending, 'table');
      return;
    }
    if (fresh.node.type.name === 'tableCell' || fresh.node.type.name === 'tableHeader') {
      const change = make('changed', 'table', fresh, old, fresh.pos);
      wholeInsert(change, fresh.node, fresh.pos);
      if (old.node.textContent) change.removed.push({ at: change.inserted[0]?.from ?? fresh.pos, text: old.node.textContent });
      pending.push({ change });
      return;
    }
    if (fresh.node.isTextblock) {
      changedText(old, fresh, type, pending);
      return;
    }
    // A list item normally contains one paragraph. Keep the item range for
    // navigation, but compute insertions in the actual textblock.
    if (old.node.childCount === 1 && fresh.node.childCount === 1 &&
      old.node.firstChild?.isTextblock && fresh.node.firstChild?.isTextblock) {
      const a = { ...old, node: old.node.firstChild, pos: old.pos + 1 };
      const b = { ...fresh, node: fresh.node.firstChild, pos: fresh.pos + 1 };
      changedText(a, b, type, pending, fresh, old);
      return;
    }
  }
  const change = make('changed', type, fresh, old, fresh.pos);
  wholeInsert(change, fresh.node, fresh.pos);
  if (old.node.textContent) change.removed.push({ at: fresh.pos, text: old.node.textContent });
  pending.push({ change });
}

function compare(a: Block[], b: Block[], last: number, pending: Pending[], override?: Change['detail']) {
  const pairs = alignBlocks(a, b);
  let next = 0;
  for (const p of pairs) {
    const old = p.original === undefined ? undefined : a[p.original];
    const fresh = p.modified === undefined ? undefined : b[p.modified];
    const anchor = fresh?.pos ?? b[next]?.pos ?? last;
    if (p.modified !== undefined) next = p.modified + 1;
    if (p.kind === 'equal') continue;
    if (old && fresh) {
      paired(old, fresh, override ?? detail(fresh), pending);
      continue;
    }
    if (old) {
      const change = make('removed', override ?? detail(old), undefined, old, anchor);
      pending.push({ change, key: old.key });
    }
    if (fresh) {
      const change = make('added', override ?? detail(fresh), fresh, undefined, anchor);
      wholeInsert(change, fresh.node, fresh.pos);
      pending.push({ change, key: fresh.key });
    }
  }
}

export function propertyEntries(text: string) {
  const lines = text.split('\n');
  const props = parseProps(text);
  const starts: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    if (!lines[i] || /^[\s#]/.test(lines[i])) continue;
    // Use the properties parser's own key recognition rather than a second YAML grammar.
    if (parseProps(`---\n${lines[i]}\n---`).length) starts.push(i);
  }
  const close = lines.findIndex((l, j) => j > 0 && /^---[ \t]*$/.test(l));
  return props.map((prop, i) => {
    const start = starts[i] ?? 1;
    let stop = starts[i + 1] ?? close;
    if (stop < start) stop = start + 1;
    while (stop > start + 1 && (!lines[stop - 1].trim() || /^#/.test(lines[stop - 1]))) stop--;
    return { prop, md: lines.slice(start, stop).join('\n'), lines: { from: start + 1, to: stop } };
  });
}

function properties(base: string, current: string, pending: Pending[]) {
  // Props are rendered outside ProseMirror; position zero anchors them above the body.
  const old = new Map(propertyEntries(base).map((e) => [e.prop.key, e]));
  const fresh = new Map(propertyEntries(current).map((e) => [e.prop.key, e]));
  for (const k of new Set([...fresh.keys(), ...old.keys()])) {
    const a = old.get(k), b = fresh.get(k);
    if (a && b && a.prop.raw === b.prop.raw) continue;
    const previous = a ? a.prop.raw : undefined;
    pending.push({ change: {
      kind: a && b ? 'changed' : b ? 'added' : 'removed', detail: 'property',
      from: 0, to: 0, inserted: [], removed: previous === undefined ? [] : [{ at: 0, text: previous }],
      lines: b?.lines ?? a?.lines ?? { from: 1, to: 1 }, baseLines: a?.lines,
      removedMarkdown: a?.md, note: k, previousValue: a?.prop.raw, currentValue: b?.prop.raw,
    } });
  }
}

function finish(pending: Pending[]): ChangeSet {
  const removed = new Map<string, { items: Pending[]; next: number }>();
  for (const item of pending) {
    if (item.change.kind !== 'removed' || item.key === undefined) continue;
    const queue = removed.get(item.key) ?? { items: [], next: 0 };
    queue.items.push(item);
    removed.set(item.key, queue);
  }
  const consumed = new Set<Pending>();
  for (const item of pending) {
    if (item.change.kind !== 'added' || item.key === undefined) continue;
    const queue = removed.get(item.key);
    const old = queue?.items[queue.next++];
    if (!old) continue;
    consumed.add(old);
    item.change.kind = 'moved';
    item.change.movedFrom = old.change.from;
    item.change.baseLines = old.change.baseLines;
    item.change.removedMarkdown = old.change.removedMarkdown;
    item.change.inserted = [];
  }
  const remaining = pending.filter(p => !consumed.has(p));
  for (let i = 0; i + 1 < remaining.length; i++) {
    const a = remaining[i].change, b = remaining[i + 1].change;
    if (a.kind !== 'removed' || a.detail !== 'heading' || b.kind !== 'removed' ||
        b.detail === 'heading' || a.from !== b.from || !a.baseLines || !b.baseLines) continue;
    a.removedMarkdown += '\n\n' + b.removedMarkdown;
    a.removedNodes = [...a.removedNodes ?? [], ...b.removedNodes ?? []];
    a.blockCount = a.removedNodes.length;
    a.baseLines = { from: a.baseLines.from, to: b.baseLines.to };
    a.lines = a.baseLines;
    remaining.splice(i + 1, 1);
  }
  const counts = { added: 0, removed: 0, changed: 0, moved: 0 };
  const changes = remaining.map((p) => p.change)
    .sort((a, b) => a.from - b.from || (a.detail === 'property' ? -1 : 0) - (b.detail === 'property' ? -1 : 0) || a.lines.from - b.lines.from)
    .map((change, i) => {
      counts[change.kind]++;
      return { ...change, id: i + 1 };
    });
  return { changes, counts };
}

// One-entry cache: the selected base is stable across live editor transactions.
let cachedBase: { text: string; blocks: Block[] } | undefined;

export function computeChanges(doc: PMNode, base: string, current: string): ChangeSet {
  const a = splitFrontmatter(base.replace(/\r\n/g, '\n'));
  const b = splitFrontmatter(current.replace(/\r\n/g, '\n'));
  const pending: Pending[] = [];
  if (a.frontmatter !== b.frontmatter) properties(a.frontmatter, b.frontmatter, pending);
  if (a.body !== b.body) {
    if (cachedBase?.text !== base) cachedBase = { text: base, blocks: blocks(docFromJSON(parse(a.body)), a.body, lineCount(a.frontmatter)) };
    const old = cachedBase.blocks;
    // Restore the live document's reference definitions before serializing its blocks.
    setRefDefs(b.body);
    const fresh = blocks(doc, b.body, lineCount(b.frontmatter));
    compare(old, fresh, doc.content.size, pending);
  }
  return finish(pending);
}
