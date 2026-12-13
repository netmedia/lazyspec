// Fingerprint top-level blocks and relocate saved anchors using block context and local edit mappings.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import type { BookmarkAnchor, BookmarkItem } from '../../protocol';

type Fingerprint = { hash: number; preview: string };
export type Block = Fingerprint & { node: PMNode; index: number; pos: number };
export interface BlockIndex {
  blocks: Block[];
  byHash: Map<number, number[]>;
}

const PREVIEW_LENGTH = 160;
const LONG_BLOCK = 160;
const NEARBY = 24;
const normalise = (value: string) => value.replace(/\s+/gu, ' ').trim().toLowerCase();
const leafLabel = (node: PMNode) => String(node.attrs.alt || node.attrs.src || node.type.name);
const fingerprints = new WeakMap<PMNode, Fingerprint>();

/** Yield even inside a large code fence or deeply nested block. */
function* fingerprint(node: PMNode): Generator<void, Fingerprint> {
  const cached = fingerprints.get(node);
  if (cached) return cached;
  let hash = 2166136261;
  let preview = '';
  let whitespace = false;
  let hasText = false;
  const append = (value: string) => {
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  };
  append(node.type.name + '\n');
  const pending = [{ node, child: 0 }];
  while (pending.length) {
    const frame = pending.at(-1)!;
    if (frame.node.isLeaf) {
      const current = frame.node;
      const text = current.isText ? current.text ?? '' : leafLabel(current);
      for (let start = 0; start < text.length; start += 2048) {
        const part = text.slice(start, start + 2048).replace(/\s+/gu, ' ');
        const value = whitespace || !hasText ? part.trimStart() : part;
        const body = value.trimEnd();
        if (body) {
          const prefix = hasText && whitespace ? ' ' : '';
          append(prefix + body.toLowerCase());
          if (preview.length < PREVIEW_LENGTH) preview = (preview + prefix + body).slice(0, PREVIEW_LENGTH);
          hasText = true;
        }
        whitespace = part.endsWith(' ');
        if (!current.isText || text.length > 2048) yield;
      }
    }
    if (frame.child === frame.node.childCount) {
      if (frame.node.isBlock && hasText) whitespace = true;
      pending.pop();
    } else {
      pending.push({ node: frame.node.child(frame.child++), child: 0 });
    }
    yield;
  }
  const value = { hash: hash >>> 0, preview };
  fingerprints.set(node, value);
  return value;
}

export function* indexBlocks(doc: PMNode): Generator<void, BlockIndex> {
  const blocks: Block[] = [];
  const byHash = new Map<number, number[]>();
  let pos = 0;
  for (let index = 0; index < doc.childCount; index++) {
    const node = doc.child(index);
    const print = yield* fingerprint(node);
    blocks.push({ ...print, node, pos, index });
    const matches = byHash.get(print.hash);
    if (matches) matches.push(index);
    else byHash.set(print.hash, [index]);
    pos += node.nodeSize;
    yield;
  }
  return { blocks, byHash };
}

export function blockAt(blocks: readonly Block[], pos: number): Block | undefined {
  let lo = 0, hi = blocks.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (blocks[mid].pos <= pos) lo = mid + 1;
    else hi = mid;
  }
  return blocks[Math.max(0, lo - 1)];
}

export function anchorAt({ blocks }: BlockIndex, block: Block, id: string, offset: number): BookmarkAnchor {
  const { index, node, hash, preview } = block;
  return {
    id, index,
    offset: node.content.size >= LONG_BLOCK ? Math.max(0, Math.min(offset, node.content.size)) : 0,
    fingerprint: { block: hash, before: blocks[index - 1]?.hash ?? null, after: blocks[index + 1]?.hash ?? null },
    preview,
  };
}

export function sameAnchor(a: BookmarkAnchor, b: BookmarkAnchor): boolean {
  return a.id === b.id && a.index === b.index && a.offset === b.offset && a.preview === b.preview &&
    a.fingerprint.block === b.fingerprint.block && a.fingerprint.before === b.fingerprint.before &&
    a.fingerprint.after === b.fingerprint.after;
}

function localTarget(previous: Block, offset: number, edits: readonly Transaction[], next: BlockIndex) {
  let start = previous.pos;
  let end = start + previous.node.nodeSize;
  let pos = start + offset;
  for (const { mapping } of edits) {
    const left = mapping.mapResult(start, 1);
    const right = mapping.mapResult(end, -1);
    if (left.pos >= right.pos || (left.deleted && right.deleted)) return;
    start = left.pos;
    end = right.pos;
    pos = mapping.map(pos, offset === 0 ? 1 : -1);
  }
  const block = blockAt(next.blocks, offset ? Math.max(start, Math.min(pos, end - 1)) : start);
  if (block && block.pos < end && block.pos + block.node.nodeSize > start) return { block, offset: pos - block.pos };
}

function nearest(matches: readonly number[], index: number): number {
  let lo = 0, hi = matches.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (matches[mid] < index) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function exactTarget(anchor: BookmarkAnchor, next: BlockIndex, previous?: Block): Block | undefined {
  const { index, fingerprint: { block, before, after } } = anchor;
  const matches = next.byHash.get(block);
  if (!matches?.length) return;
  const middle = nearest(matches, index);
  let best: Block | undefined;
  let bestScore = -Infinity;
  for (let i = Math.max(0, middle - NEARBY); i < Math.min(matches.length, middle + NEARBY); i++) {
    const at = matches[i];
    const candidate = next.blocks[at];
    const score = (candidate.node === previous?.node ? 120 : 0) +
      (before === (next.blocks[at - 1]?.hash ?? null) ? 18 : 0) +
      (after === (next.blocks[at + 1]?.hash ?? null) ? 18 : 0) - Math.abs(at - index);
    if (score > bestScore) { best = candidate; bestScore = score; }
  }
  return best;
}

function closeNeighbour(hash: number | null, expected: number, next: BlockIndex): number | undefined {
  if (hash === null) return expected < 0 ? -1 : next.blocks.length;
  const matches = next.byHash.get(hash) ?? [];
  const i = nearest(matches, expected);
  const a = matches[i - 1], b = matches[i];
  return a !== undefined && (b === undefined || expected - a <= b - expected) ? a : b;
}

function similar(old: Set<string>, preview: string): number {
  const words = new Set(normalise(preview).split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  let common = 0;
  for (const word of words) if (old.has(word)) common++;
  return common && common / Math.max(old.size, words.size);
}

function editedTarget(anchor: BookmarkAnchor, next: BlockIndex, previous?: Block): Block | undefined {
  const { index, fingerprint: { before, after } } = anchor;
  const left = closeNeighbour(before, index - 1, next);
  const right = closeNeighbour(after, index + 1, next);
  if (left !== undefined && right !== undefined && right === left + 1) return; // the neighbours are now adjacent
  const constrained = left !== undefined && right !== undefined && left < right;
  const expected = constrained ? Math.min(left + 1, right - 1) : left !== undefined ? left + 1 : right !== undefined ? right - 1 : index;
  const from = Math.max(0, constrained ? left + 1 : expected - NEARBY);
  const to = Math.min(next.blocks.length, constrained ? right : expected + NEARBY + 1, from + NEARBY * 2 + 1);
  const words = new Set(normalise(anchor.preview).split(/[^\p{L}\p{N}]+/u).filter(Boolean));
  let best: Block | undefined;
  let bestScore = -Infinity;
  for (let i = from; i < to; i++) {
    const candidate = next.blocks[i];
    if (previous && candidate.node.type !== previous.node.type) continue;
    const similarity = similar(words, candidate.preview);
    const onlyReplacement = constrained && right === left + 2 && !!candidate.preview && !!anchor.preview;
    if (similarity < .4 && !onlyReplacement) continue;
    const score = 2 * similarity - Math.abs(i - expected) / NEARBY;
    if (score > bestScore) { best = candidate; bestScore = score; }
  }
  return best;
}

export function relocateBookmark(anchor: BookmarkAnchor, next: BlockIndex, previous?: Block, edits: readonly Transaction[] = []): BookmarkAnchor | undefined {
  if (previous && edits.length) {
    const target = localTarget(previous, anchor.offset, edits, next);
    if (target) return anchorAt(next, target.block, anchor.id, target.offset);
    // A mapped deletion can be a move. An identical surviving block from elsewhere is not that move.
    const moved = exactTarget(anchor, next, previous);
    if (moved?.node === previous.node) return anchorAt(next, moved, anchor.id, anchor.offset);
    return;
  }
  const target = exactTarget(anchor, next, previous) ?? editedTarget(anchor, next, previous);
  if (!target) return;
  let offset = anchor.offset;
  if (offset > 0 && previous && previous.hash !== target.hash) {
    const old = previous.node.content;
    const updated = target.node.content;
    const start = old.findDiffStart(updated);
    if (start !== null && start < offset - 1) {
      const end = old.findDiffEnd(updated);
      if (end) offset = offset > end.a ? offset + end.b - end.a : Math.min(offset, end.b + 1);
    }
  }
  return anchorAt(next, target, anchor.id, offset);
}

export function bookmarkItems(anchors: readonly BookmarkAnchor[], { blocks }: BlockIndex): BookmarkItem[] {
  const ordered = [...anchors].sort((a, b) => a.index - b.index || a.offset - b.offset);
  const headings: { level: number; text: string }[] = [];
  let i = 0;
  return ordered.map(({ id, index, offset, preview }) => {
    for (; i <= index && i < blocks.length; i++) {
      const { node, preview: text } = blocks[i];
      if (node.type.name !== 'heading') continue;
      const level = Number(node.attrs.level);
      while (headings.length && headings[headings.length - 1].level >= level) headings.pop();
      if (text) headings.push({ level, text });
    }
    return { id, index, offset, preview: preview || blocks[index]?.node.type.name || '', path: headings.map(h => h.text).join(' › ').slice(0, 480) };
  });
}
