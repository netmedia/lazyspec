// Fingerprint top-level blocks and relocate saved anchors using block context and local edit mappings.
import type { Node as PMNode } from '@tiptap/pm/model';
import { TextSelection, type Transaction } from '@tiptap/pm/state';
import type { BookmarkAnchor, BookmarkItem } from '../../protocol';
import { AnnotationText } from './annotationText';
import { mapAnnotationRange, resolveText, type AnnotationRange } from './annotationSelectors';
import { findElement, selectedElement } from './annotationElements';
import { fallbackNodePosition, fallbackText, movedTarget, previewWords, recoveryBlock, similar, targetNodePosition } from './anchorFallback';

type Fingerprint = { hash: number; preview: string };
export type Block = Fingerprint & { node: PMNode; index: number; pos: number; section: string };
export interface BlockIndex {
  blocks: Block[];
  byHash: Map<number, number[]>;
  doc: PMNode;
  text: AnnotationText;
}

const PREVIEW_LENGTH = 80;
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
  const text = new AnnotationText();
  const headings: { level: number; text: string }[] = [];
  let section = '', pos = 0;
  for (let index = 0; index < doc.childCount; index++) {
    const node = doc.child(index);
    const print = yield* fingerprint(node);
    yield* text.append(node, pos);
    if (node.type.name === 'heading') {
      const level = Number(node.attrs.level);
      while (headings.length && headings[headings.length - 1].level >= level) headings.pop();
      headings.push({ level, text: print.preview });
      section = headings.map(h => h.text).join(' › ').slice(0, 480);
    }
    blocks.push({ ...print, node, pos, index, section });
    const matches = byHash.get(print.hash);
    if (matches) matches.push(index);
    else byHash.set(print.hash, [index]);
    pos += node.nodeSize;
    yield;
  }
  return { blocks, byHash, text, doc };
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
    preview, section: block.section,
  };
}

export function annotationAt(index: BlockIndex, id: string, from: number, to = from, nodeSelection = false): BookmarkAnchor | undefined {
  const block = blockAt(index.blocks, from);
  if (!block) return;
  const anchor = anchorAt(index, block, id, from - block.pos);
  if (nodeSelection || from === to) {
    const target = selectedElement(index, block, from, nodeSelection);
    if (target) return { ...anchor, element: target.element, offset: target.from - block.pos };
    const resolved = index.doc.resolve(from);
    let node = nodeSelection ? resolved.nodeAfter : null, nodePos = from;
    if (!node) {
      // Prefer the containing list item over its first paragraph.
      for (let d = resolved.depth; d > 0; d--) {
        const candidate = resolved.node(d);
        if (['listItem', 'taskItem'].includes(candidate.type.name)) {
          node = candidate; nodePos = resolved.before(d); break;
        }
        if (!node && candidate.isTextblock) { node = candidate; nodePos = resolved.before(d); }
      }
      if (!node && from === block.pos) node = block.node;
    }
    const kind = node?.type.name;
    if (node && (kind === 'paragraph' || kind === 'heading' || kind === 'listItem' || kind === 'taskItem')) {
      const first = index.doc.resolve(nodePos + 1), last = index.doc.resolve(nodePos + node.nodeSize - 1);
      const range = TextSelection.between(first, last);
      return { ...anchor, targetNode: kind, ...index.text.selectors(range.from, range.to),
        offset: node === block.node ? anchor.offset : nodePos - block.pos };
    }
    return anchor;
  }
  return { ...anchor, ...index.text.selectors(from, to), offset: from - block.pos };
}

/** Resolve a projected anchor for decorations or jumps without doing a search during layout. */
export function annotationRange(anchor: BookmarkAnchor, index: BlockIndex): AnnotationRange | undefined {
  const block = index.blocks[anchor.index];
  if (!block || anchor.detached) return;
  const position = anchor.position;
  const from = position && index.text.posAtUnit(index.text.unitAtPoint(position.start));
  if (anchor.targetNode) {
    const pos = index.doc.resolve(from ?? Math.min(block.pos + anchor.offset + 1, block.pos + block.node.nodeSize - 1));
    for (let depth = pos.depth; depth > 0; depth--) {
      if (pos.node(depth).type.name === anchor.targetNode) return { from: pos.before(depth), to: pos.after(depth), node: true };
    }
    return;
  }
  if (from !== undefined && position && anchor.quote) {
    const to = index.text.posAtUnit(index.text.unitAtPoint(position.end), true);
    return { from, to, node: false };
  }
  if (anchor.element) {
    const from = block.pos + anchor.offset;
    const node = from < block.pos + block.node.nodeSize && index.doc.nodeAt(from);
    return node ? { from, to: from + node.nodeSize, node: true } : undefined;
  }
  return { from: block.pos, to: block.pos + block.node.nodeSize, node: true };
}

export function sameAnchor(a: BookmarkAnchor, b: BookmarkAnchor): boolean {
  const quoteEqual = (x: BookmarkAnchor['quote'], y: BookmarkAnchor['quote']) =>
    x?.exact === y?.exact && x?.prefix === y?.prefix && x?.suffix === y?.suffix;
  return a.id === b.id && a.index === b.index && a.offset === b.offset && a.preview === b.preview &&
    a.fingerprint.block === b.fingerprint.block && a.fingerprint.before === b.fingerprint.before &&
    a.fingerprint.after === b.fingerprint.after && a.name === b.name && a.note === b.note &&
    a.type === b.type && a.lineHint === b.lineHint && a.targetNode === b.targetNode && a.status === b.status && a.section === b.section && !!a.detached === !!b.detached &&
    !!a.unanchored === !!b.unanchored && quoteEqual(a.quote, b.quote) && quoteEqual(a.endQuote, b.endQuote) &&
    a.position?.start === b.position?.start && a.position?.end === b.position?.end &&
    a.element?.kind === b.element?.kind && a.element?.key === b.element?.key && a.element?.block === b.element?.block &&
    (a.replies === b.replies || (a.replies?.length === b.replies?.length && !!a.replies?.every((reply, i) => {
      const other = b.replies![i];
      return reply.author === other.author && reply.date === other.date && reply.text === other.text;
    })));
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

function* editedTarget(anchor: BookmarkAnchor, next: BlockIndex, previous?: Block): Generator<void, Block | null | undefined> {
  const words = previewWords(anchor.preview);
  if (words.size) {
    const moved = yield* movedTarget(words, next, previous);
    if (moved !== undefined) return moved;
  }
  const { index, fingerprint: { before, after } } = anchor;
  const left = closeNeighbour(before, index - 1, next);
  const right = closeNeighbour(after, index + 1, next);
  if (left !== undefined && right !== undefined && right === left + 1) return; // the neighbours are now adjacent
  const constrained = left !== undefined && right !== undefined && left < right;
  const expected = constrained ? Math.min(left + 1, right - 1) : left !== undefined ? left + 1 : right !== undefined ? right - 1 : index;
  const from = Math.max(0, constrained ? left + 1 : expected - NEARBY);
  const to = Math.min(next.blocks.length, constrained ? right : expected + NEARBY + 1, from + NEARBY * 2 + 1);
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

function* relocateBlock(anchor: BookmarkAnchor, next: BlockIndex, previousIndex?: BlockIndex, edits: readonly Transaction[] = []): Generator<void, BookmarkAnchor | null | undefined> {
  if (anchor.detached) {
    const block = yield* recoveryBlock(anchor, next);
    return block ? anchorAt(next, block, anchor.id, anchor.offset) : block;
  }
  const previous = previousIndex?.blocks[anchor.index];
  const count = (index: BlockIndex | undefined) => index?.byHash.get(anchor.fingerprint.block)?.length ?? 0;
  const lostCopy = count(previousIndex) > count(next);
  if (previous && edits.length) {
    const target = localTarget(previous, anchor.offset, edits, next);
    if (target) return anchorAt(next, target.block, anchor.id, target.offset);
    // A mapped deletion can be a move. An identical surviving block from elsewhere is not that move.
    const moved = exactTarget(anchor, next, previous);
    if (moved?.node === previous.node && !lostCopy) return anchorAt(next, moved, anchor.id, anchor.offset);
    return;
  }
  const exact = exactTarget(anchor, next, previous);
  // When one of several identical blocks disappeared, verify whether this copy's neighbours closed the gap.
  if (exact && lostCopy) {
    const left = closeNeighbour(anchor.fingerprint.before, anchor.index - 1, next);
    const right = closeNeighbour(anchor.fingerprint.after, anchor.index + 1, next);
    if (left !== undefined && right === left + 1) return;
  }
  const target = exact ?? (yield* editedTarget(anchor, next, previous));
  if (!target) return target;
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

/** Searches yield between candidates, so shared selectors can be relocated on the editor's idle budget. */
export function* relocateAnnotation(anchor: BookmarkAnchor, next: BlockIndex, previous?: BlockIndex, edits: readonly Transaction[] = []): Generator<void, BookmarkAnchor | undefined> {
  const { detached: _detached, unanchored, ...saved } = anchor;
  if (unanchored && !anchor.detached) {
    let best = next.blocks[0], score = 0;
    const needle = normalise(saved.preview);
    if (needle) {
      const words = previewWords(needle);
      for (const candidate of next.blocks) {
        let similarity = similar(words, candidate.preview);
        const start = next.text.unitAtPos(candidate.pos);
        const end = next.text.unitAtPos(candidate.pos + candidate.node.nodeSize - 1);
        for (let at = start; at < end; at += 2048) {
          const value = next.text.text.slice(at, Math.min(end, at + 2048 + needle.length));
          if (normalise(value).includes(needle)) { similarity = 2; break; }
          yield;
        }
        if (similarity > score) { best = candidate; score = similarity; }
        if (score === 2) break;
        yield;
      }
    }
    const at = best && annotationAt(next, saved.id, best.pos, best.pos, true);
    return at && { ...saved, ...at };
  }
  const base = yield* relocateBlock(anchor, next, previous, edits);
  if (base === null && !saved.element && !(anchor.detached && saved.quote)) return;
  const preferred = base ? next.blocks[base.index] : anchor.detached ? undefined : next.blocks[saved.index];
  const old = previous && annotationRange(saved, previous);
  const mapped = mapAnnotationRange(old, edits);
  const copies = next.byHash.get(saved.fingerprint.block)?.length ?? 0;
  if (!base && copies && copies < (previous?.byHash.get(saved.fingerprint.block)?.length ?? 0)) return;
  if (saved.element) {
    // When the user edits a targeted fence/cell in place its identity key can change.
    // Map both edges: a deleted/replaced node must go through the normal key search.
    const candidate = mapped && blockAt(next.blocks, mapped.from);
    const target = candidate && selectedElement(next, candidate, mapped!.from, true);
    let hit = target && target.to === mapped?.to && target.element.kind === saved.element.kind ? target : undefined;
    hit ??= yield* findElement(next, anchor, preferred);
    if (!hit) return;
    const block = next.blocks[hit.element.block];
    return { ...saved, ...anchorAt(next, block, saved.id, 0), element: hit.element, offset: hit.from - block.pos };
  }
  if (saved.quote) {
    // A surviving mapped paragraph/item keeps its identity even when all its words are rewritten.
    const mappedNode = mapped && next.doc.nodeAt(mapped.from);
    const nodeMatch = mapped && saved.targetNode && mappedNode?.type.name === saved.targetNode &&
      mapped.to === mapped.from + mappedNode.nodeSize;
    let range = nodeMatch ? { from: mapped.from + 1, to: mapped.to - 1 } : yield* resolveText(anchor, next.text, preferred, mapped?.from, mapped?.to);
    if (range === null) return;
    const fallback = !range && !edits.length && base ? next.blocks[base.index] : undefined;
    if (saved.targetNode) {
      const nodePos = range ? targetNodePosition(next.doc, range.from, saved.targetNode)
        : fallback && (yield* fallbackNodePosition(anchor, next, fallback));
      if (nodePos === undefined) return;
      const refreshed = annotationAt(next, saved.id, nodePos, nodePos, true);
      if (!refreshed?.quote) return;
      const { quote: _q, endQuote: _end, position: _p, ...metadata } = saved;
      const block = next.blocks[refreshed.index];
      return { ...metadata, ...refreshed, offset: nodePos === block.pos && base?.index === block.index ? base.offset : refreshed.offset };
    }
    if (fallback) range = yield* fallbackText(saved, next, fallback);
    if (!range) return;
    const block = blockAt(next.blocks, range.from)!;
    const { endQuote: _oldEnd, ...metadata } = saved;
    return { ...metadata, ...anchorAt(next, block, saved.id, 0), ...next.text.selectors(range.from, range.to), offset: range.from - block.pos };
  }
  return base ? { ...saved, ...base } : undefined;
}

export function relocateBookmark(anchor: BookmarkAnchor, index: BlockIndex, previous?: BlockIndex, edits: readonly Transaction[] = []) {
  const work = relocateAnnotation(anchor, index, previous, edits);
  let result = work.next();
  while (!result.done) result = work.next();
  return result.value;
}

export function bookmarkItems(anchors: readonly BookmarkAnchor[], { blocks }: BlockIndex): BookmarkItem[] {
  return [...anchors].sort((a, b) => a.index - b.index || a.offset - b.offset).map(({ id, index, offset, preview, name }) => ({
    id, index, offset, preview: preview || blocks[index]?.node.type.name || '', path: blocks[index]?.section ?? '', ...(name ? { name } : {}),
  }));
}
