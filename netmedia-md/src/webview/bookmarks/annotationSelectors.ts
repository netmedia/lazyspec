// Match text selector endpoints against the projected document, with bounded idle work per search step.
import type { Transaction } from '@tiptap/pm/state';
import type { BookmarkAnchor } from '../../protocol';
import type { Block } from './anchors';
import type { AnnotationText } from './annotationText';

type Quote = NonNullable<BookmarkAnchor['quote']>;
export type AnnotationRange = { from: number; to: number; node: boolean };

export function mapAnnotationRange(range: AnnotationRange | undefined, edits: readonly Transaction[]) {
  if (!range || !edits.length) return;
  let { from, to } = range;
  for (const tr of edits) {
    const left = tr.mapping.mapResult(from, 1), right = tr.mapping.mapResult(to, -1);
    if (left.pos >= right.pos || (left.deleted && right.deleted)) return;
    from = left.pos; to = right.pos;
  }
  return { from, to };
}

function contextScore(text: string, start: number, end: number, quote: Quote) {
  let before = 0, after = 0;
  while (before < quote.prefix.length && text[start - before - 1] === quote.prefix.at(-before - 1)) before++;
  while (after < quote.suffix.length && text[end + after] === quote.suffix[after]) after++;
  return before + after;
}

type Span = { start: number; end: number };
function* matchQuote(project: AnnotationText, q: Quote, hint: number, block: Block | undefined, min: number, recovering: boolean): Generator<void, Span | null | undefined> {
  const text = project.text;
  const { exact } = q;
  if (!exact) return;
  const span = (at: number) => ({ start: at, end: at + exact.length });
  if (!recovering && hint >= min && text.startsWith(exact, hint) &&
      contextScore(text, hint, hint + exact.length, q) === q.prefix.length + q.suffix.length) return span(hint);
  let best = -1, score = -1, tied = false;
  const blockStart = block && project.unitAtPos(block.pos);
  const blockEnd = block && project.unitAtPos(block.pos + block.node.nodeSize - 1);
  for (let start = min; start < text.length; start += 8192) {
    const chunk = text.slice(start, start + 8192 + exact.length - 1);
    let at = chunk.indexOf(exact);
    while (at >= 0 && at < 8192) {
      const pos = start + at;
      const inBlock = blockStart !== undefined && blockEnd !== undefined && pos >= blockStart && pos < blockEnd;
      const points = contextScore(text, pos, pos + exact.length, q) + (recovering && inBlock ? .5 : 0);
      if (points > score || (!recovering && points === score && Math.abs(pos - hint) < Math.abs(best - hint))) {
        score = points; best = pos; tied = false;
      } else if (points === score) tied = true;
      at = chunk.indexOf(exact, at + 1);
      yield;
    }
    yield;
  }
  if (best >= 0) return recovering && tied ? null : span(best);
  if (!block) return;
  // Approximate substring matching within the hinted block. Each DP cell remembers where
  // its substring started, so inserted and removed characters update both endpoints.
  if (exact.length < 4) return;
  const begin = Math.max(min, project.unitAtPos(block.pos));
  const stop = project.unitAtPos(block.pos + block.node.nodeSize - 1);
  const limit = Math.max(1, Math.floor(exact.length / 4));
  let prev = Uint16Array.from({ length: exact.length + 1 }, (_, i) => i);
  let next = new Uint16Array(prev.length);
  let starts = new Int32Array(prev.length).fill(begin), nextStarts = new Int32Array(prev.length);
  let candidate: Span | undefined, quality = -Infinity, ambiguous = false;
  for (let pos = begin; pos < stop; pos++) {
    next[0] = 0;
    nextStarts[0] = pos + 1;
    for (let j = 1; j <= exact.length; j++) {
      const substitute = prev[j - 1] + Number(exact[j - 1] !== text[pos]);
      const insert = prev[j] + 1, remove = next[j - 1] + 1;
      const best = Math.min(substitute, insert, remove);
      next[j] = best;
      nextStarts[j] = best === substitute ? starts[j - 1] : best === insert ? starts[j] : nextStarts[j - 1];
    }
    const distance = next[exact.length];
    if (distance <= limit) {
      const start = nextStarts[exact.length], end = pos + 1;
      const proximity = recovering ? 0 : Math.min(1, Math.abs(start - hint) / 10000);
      const value = -distance * 100 + contextScore(text, start, end, q) - proximity;
      if (value > quality) { candidate = { start, end }; quality = value; ambiguous = false; }
      // Neighboring endpoints for one edited passage can share an edit distance.
      else if (recovering && value === quality && candidate && start >= candidate.end) ambiguous = true;
    }
    [prev, next] = [next, prev];
    [starts, nextStarts] = [nextStarts, starts];
    if ((pos - begin) % 128 === 0) yield;
  }
  return ambiguous ? null : candidate;
}

/** Null marks competing matches. Less specific block selectors must not override that tie. */
export function* resolveText(anchor: BookmarkAnchor, project: AnnotationText, block: Block | undefined, hintFrom?: number, hintTo?: number): Generator<void, AnnotationRange | null | undefined> {
  if (!anchor.quote) return;
  const start = hintFrom === undefined ? project.unitAtPoint(anchor.position?.start ?? 0) : project.unitAtPos(hintFrom);
  const first = yield* matchQuote(project, anchor.quote, start, block, 0, !!anchor.detached);
  if (!first) return first;
  let end = first.end;
  if (anchor.endQuote) {
    const hint = hintTo === undefined ? project.unitAtPoint(anchor.position?.end ?? 0) : project.unitAtPos(hintTo);
    const last = yield* matchQuote(project, anchor.endQuote, hint - anchor.endQuote.exact.length, block, first.end, !!anchor.detached);
    if (!last) return last;
    end = last.end;
  }
  return { from: project.posAtUnit(first.start), to: project.posAtUnit(end, true), node: false };
}
