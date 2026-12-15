// Map source-only suggestions to editor coordinates without changing the document tree.
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import type { SuggestionSpan } from '../../protocol';
import { ghostSourceHash } from '../../shared/ghostSource';
import { sourceMapping } from '../markdown/sourceMapping';
import { splitFrontmatter } from '../markdown/markdown';
import { sourceProjection } from '../sync';
import { blockAt, type BlockIndex } from './anchors';
import type { AnnotationTarget } from './navigation';

function offsets(body: string, prefix: number, crlf: boolean) {
  const extra: number[] = [];
  if (crlf) for (let i = body.indexOf('\n'); i >= 0; i = body.indexOf('\n', i + 1)) extra.push(i);
  return (lf: number) => {
    let low = 0, high = extra.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (extra[mid] < lf) low = mid + 1;
      else high = mid;
    }
    return lf + low + prefix;
  };
}

export function suggestionSource(index: BlockIndex, projected: ReturnType<typeof sourceProjection>, loaded?: string) {
  const { body, starts, crlf } = projected;
  const source = loaded !== undefined && splitFrontmatter(loaded).body.replace(/\r\n/g, '\n') === body ? loaded : projected.source;
  const offset = offsets(body, splitFrontmatter(source).frontmatter.length, crlf);
  const groups: { first: number; last: number; start: number; end: number }[] = [];
  const byIndex = new Map<number, typeof groups[number]>();
  for (const [i, start] of starts.entries()) {
    const last = groups.at(-1), block = index.blocks[i];
    if (!block || start >= body.length) continue;
    if (last && last.start === start) {
      last.last = i;
      byIndex.set(i, last);
    } else {
      if (last) last.end = start;
      const group = { first: i, last: i, start, end: body.length };
      groups.push(group);
      byIndex.set(i, group);
    }
  }
  const maps = new Map<number, ReturnType<typeof sourceMapping>>();
  type Group = typeof groups[number];
  const startPos = (group: Group) => index.blocks[group.first].pos;
  const endPos = (group: Group) => {
    const block = index.blocks[group.last];
    return block.pos + block.node.nodeSize;
  };
  function groupAt(from: number) {
    let low = 0, high = groups.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (offset(groups[mid].start) <= from) low = mid + 1;
      else high = mid;
    }
    return groups[low - 1];
  }
  function map(group: Group) {
    let value = maps.get(group.first);
    if (!value) {
      const nodes = index.blocks.slice(group.first, group.last + 1).map(block => block.node);
      const slice = body.slice(group.start, group.end);
      value = sourceMapping(index.doc.copy(Fragment.fromArray(nodes)), slice, nodes.map(() => 0), offset(group.start), crlf);
      maps.set(group.first, value);
    }
    return value;
  }
  const contentEnd = (group: Group) => offset(group.start + body.slice(group.start, group.end).replace(/\n+$/, '').length);
  return {
    source,
    hash: ghostSourceHash(source),
    selection(target: AnnotationTarget): SuggestionSpan | undefined {
      if (!target.node && target.from === 0 && target.to === index.doc.content.size) {
        return { from: offset(0), to: source.length };
      }
      const first = byIndex.get(blockAt(index.blocks, target.from)?.index ?? -1);
      const last = byIndex.get(blockAt(index.blocks, Math.max(target.from, target.to - 1))?.index ?? -1);
      if (!first || !last) return;
      if (target.node || target.from === target.to) return { from: offset(first.start), to: contentEnd(first) };
      const start = target.from - startPos(first), end = target.to - startPos(last);
      const from = target.from <= startPos(first) ? offset(first.start) : map(first).sourceRange(start, start + 1)?.from;
      const to = target.to >= endPos(last) ? contentEnd(last) : map(last).sourceRange(end - 1, end)?.to;
      if (from !== undefined && to !== undefined && from < to) return { from, to };
      return;
    },
    visual(range: SuggestionSpan): AnnotationTarget | undefined {
      const first = groupAt(range.from), last = groupAt(Math.max(range.from, range.to - 1));
      if (!first || !last) return;
      const start = map(first).visualRange(range.from, Math.min(range.to, offset(first.end)));
      const end = last === first ? start : map(last).visualRange(offset(last.start), range.to);
      if (start && end) return { from: startPos(first) + start.from, to: startPos(last) + end.to, node: false };
      if (first === last && first.first === first.last) return { from: startPos(first), to: endPos(first), node: true };
      const from = start ? startPos(first) + start.from : startPos(first);
      const to = end ? startPos(last) + end.to : endPos(last);
      return from < to ? { from, to, node: false } : undefined;
    },
  };
}

export type SuggestionSource = ReturnType<typeof suggestionSource>;

export function suggestionCommandSource(doc: PMNode, loaded: { source: string; doc: PMNode } | undefined) {
  const projection = sourceProjection();
  const unchanged = loaded?.doc === doc;
  return { projection, loaded: unchanged ? loaded.source : undefined,
    hash: ghostSourceHash(unchanged ? loaded.source : projection.source),
    flush: () => { if (!unchanged) projection.flush(); } };
}
