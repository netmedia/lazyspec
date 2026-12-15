// Recover reworded blocks and quoted spans when an external edit has no transaction mapping.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { BookmarkAnchor } from '../../protocol';
import type { Block, BlockIndex } from './anchors';
import type { AnnotationRange } from './annotationSelectors';

const MOVED_SIMILARITY = .65;
const MOVED_SCORE_MARGIN = .1;

export function previewWords(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu));
}

export function similar(old: Set<string>, preview: string): number {
  const words = previewWords(preview);
  let common = 0;
  for (const word of words) if (old.has(word)) common++;
  return common && common / Math.max(old.size, words.size);
}

/** A move needs stronger word overlap than an edit near the saved neighbours. Null marks a tie. */
export function* movedTarget(words: Set<string>, next: BlockIndex, previous?: Block): Generator<void, Block | null | undefined> {
  let best: Block | undefined;
  let bestScore = 0, runnerUp = 0;
  for (const candidate of next.blocks) {
    yield;
    if (previous && candidate.node.type !== previous.node.type) continue;
    const score = similar(words, candidate.preview);
    if (score > bestScore) {
      runnerUp = bestScore;
      bestScore = score;
      best = candidate;
    } else {
      runnerUp = Math.max(runnerUp, score);
    }
  }
  if (bestScore < MOVED_SIMILARITY) return;
  return bestScore - runnerUp <= MOVED_SCORE_MARGIN ? null : best;
}

/** Once a target has been lost, its old position alone cannot identify its replacement. */
export function* recoveryBlock(anchor: BookmarkAnchor, next: BlockIndex): Generator<void, Block | null | undefined> {
  const { block, before, after } = anchor.fingerprint;
  const matches = next.byHash.get(block);
  if (!matches?.length) {
    const words = previewWords(anchor.preview);
    return words.size ? yield* movedTarget(words, next) : undefined;
  }
  if (matches.length === 1) return next.blocks[matches[0]];
  let best: Block | null = null, bestScore = -1;
  for (const index of matches) {
    const score = Number(before === (next.blocks[index - 1]?.hash ?? null)) +
      Number(after === (next.blocks[index + 1]?.hash ?? null));
    if (score > bestScore) { best = next.blocks[index]; bestScore = score; }
    else if (score === bestScore) best = null;
    yield;
  }
  return best;
}

export function targetNodePosition(doc: PMNode, from: number, kind: BookmarkAnchor['targetNode']): number | undefined {
  const resolved = doc.resolve(from);
  for (let depth = resolved.depth; depth > 0; depth--) {
    if (resolved.node(depth).type.name === kind) return resolved.before(depth);
  }
}

export function* fallbackNodePosition(saved: BookmarkAnchor, next: BlockIndex, block: Block): Generator<void, number | undefined> {
  if (block.node.type.name === saved.targetNode) return block.pos;
  const range = yield* fallbackText(saved, next, block);
  const nodePos = range && targetNodePosition(next.doc, range.from, saved.targetNode);
  if (nodePos !== undefined && nodePos >= block.pos) return nodePos;
  if (saved.detached && block.hash !== saved.fingerprint.block) return;
  const hint = block.pos + saved.offset;
  if (hint < block.pos + block.node.nodeSize && next.doc.nodeAt(hint)?.type.name === saved.targetNode) return hint;
}

/** Find surviving word endpoints within the relocated block. */
export function* fallbackText(saved: BookmarkAnchor, { text }: BlockIndex, block: Block): Generator<void, AnnotationRange | undefined> {
  if (!saved.quote) return;
  const words = /[\p{L}\p{M}\p{N}]+/gu;
  const head = saved.quote.exact.match(words);
  const tail = saved.endQuote ? saved.endQuote.exact.match(words) : head;
  const first = head?.[0].toLowerCase(), last = tail?.at(-1)?.toLowerCase();
  if (!first || !last) return;
  const length = saved.position ? saved.position.end - saved.position.start : saved.quote.exact.length;
  const tolerance = Math.max(12, length / 2);
  const start = text.unitAtPos(block.pos);
  const stop = text.unitAtPos(block.pos + block.node.nodeSize - 1);
  const singleWord = !saved.endQuote && head?.length === 1;
  const singleLine = !saved.endQuote && !saved.quote.exact.includes('\n');
  let left = -1, bestLeft = -1, bestRight = -1, bestScore = Infinity;
  let tied = false, count = 0;
  for (const { 0: word, index } of text.text.slice(start, stop).matchAll(/[\p{L}\p{M}\p{N}]+|\n/gu)) {
    if (count++ % 128 === 0) yield;
    if (singleLine && word === '\n') {
      left = -1;
      continue;
    }
    const lower = word.toLowerCase(), end = index + word.length;
    if (singleWord && lower === first) left = index;
    if (lower === last && left !== -1) {
      const score = Math.abs(end - left - length);
      if (score < bestScore) {
        bestLeft = left; bestRight = end; bestScore = score; tied = false;
      } else if (score === bestScore) {
        tied = true;
      }
    }
    if (lower === first) left = index;
  }
  if (bestScore <= tolerance && !tied) {
    return { from: text.posAtUnit(start + bestLeft), to: text.posAtUnit(start + bestRight, true), node: false };
  }
}
