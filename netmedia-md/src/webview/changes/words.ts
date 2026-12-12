// Bounded text/line diffs with offsets in a ProseMirror textblock.
import type { Node as PMNode } from '@tiptap/pm/model';
import { alignReplacements } from './blockAlign';
import { align } from '../compare/align';
import type { Change } from './types';

type Token = { text: string; from: number; to: number };

function tokens(text: string, lines: boolean): Token[] {
  const pattern = lines ? /[^\n]*\n|[^\n]+$/g : /\s*[\p{L}\p{N}\p{M}_]+|\s*[^\s]|\s+$/gu;
  return Array.from(text.matchAll(pattern), (m) => ({ text: m[0], from: m.index, to: m.index + m[0].length }));
}

/** Inline atoms occupy one position, including breaks; PM text offsets are UTF-16. */
export function inlineText(node: PMNode): string {
  return node.textBetween(0, node.content.size, '\n', (leaf) => leaf.type.name === 'hardBreak' ? '\n' : '\ufffc');
}

export function textDiff(before: string, after: string, start: number, lines = false): Pick<Change, 'inserted' | 'removed'> {
  const { inserted, removed } = textDiffRanges(before, after, start, lines);
  return { inserted, removed };
}

/** The same minimal diff, with base offsets for read-only comparisons. */
export function textDiffRanges(before: string, after: string, start = 0, lines = false) {
  const baseRanges: { from: number; to: number }[] = [];
  const inserted: Change['inserted'] = [], removed: Change['removed'] = [];
  if (before === after) return { inserted, removed, baseRanges };
  const a = tokens(before, lines), b = tokens(after, lines);
  if (a.length + b.length > 20_000) {
    if (after) inserted.push({ from: start, to: start + after.length });
    if (before) { removed.push({ at: start, text: before }); baseRanges.push({ from: 0, to: before.length }); }
    return { inserted, removed, baseRanges };
  }
  if (lines) {
    let next = 0;
    const words = (t: Token) => new Set(t.text.match(/[\p{L}\p{N}_]+/gu) ?? []);
    const left = a.map(words), right = b.map(words);
    for (const pair of alignReplacements(a.map(t => t.text), b.map(t => t.text), (i, j) => {
      let common = 0;
      for (const word of left[i]) if (right[j].has(word)) common++;
      return 1 + 4 * common / Math.max(1, left[i].size + right[j].size - common);
    })) {
      const fresh = pair.modified === undefined ? undefined : b[pair.modified];
      const old = pair.original === undefined ? undefined : a[pair.original];
      const at = start + (fresh?.from ?? b[next]?.from ?? after.length);
      if (pair.modified !== undefined) next = pair.modified + 1;
      if (pair.kind === 'equal') continue;
      if (old) { removed.push({ at, text: old.text }); baseRanges.push({ from: old.from, to: old.to }); }
      if (fresh) inserted.push({ from: at, to: start + fresh.to });
    }
    return { inserted, removed, baseRanges };
  }
  type Run = { oldFrom: number; oldTo: number; from: number; to: number };
  const runs: Run[] = [];
  let i = 0, j = 0;
  let runA = 0, runB = 0;
  const flush = () => {
    const oldFrom = a[runA]?.from ?? before.length, from = b[runB]?.from ?? after.length;
    const oldTo = i > runA ? a[i - 1].to : oldFrom;
    const to = j > runB ? b[j - 1].to : from;
    if (oldFrom === oldTo && from === to) return;
    const previous = runs.at(-1);
    // Tiny unchanged islands between edits are more distracting than helpful.
    if (previous && /^\s*(?:\S{1,2})?\s*$/u.test(after.slice(previous.to, from))) {
      previous.oldTo = oldTo;
      previous.to = to;
    } else runs.push({ oldFrom, oldTo, from, to });
  };
  for (const pair of align(a.map((t) => t.text), b.map((t) => t.text))) {
    if (pair.kind === 'equal') {
      flush();
      runA = ++i;
      runB = ++j;
    } else {
      if (pair.original !== undefined) i++;
      if (pair.modified !== undefined) j++;
    }
  }
  flush();

  for (const run of runs) {
    // Trim equal characters, not just spacing or punctuation. Keep UTF-16
    // offsets for ProseMirror, without splitting surrogate pairs.
    while (run.oldFrom < run.oldTo && run.from < run.to &&
      before.codePointAt(run.oldFrom) === after.codePointAt(run.from)) {
      const width = (before.codePointAt(run.oldFrom) ?? 0) > 0xffff ? 2 : 1;
      run.oldFrom += width; run.from += width;
    }
    while (run.oldTo > run.oldFrom && run.to > run.from) {
      const oldWidth = /[\uDC00-\uDFFF]/.test(before[run.oldTo - 1]) && run.oldTo - run.oldFrom > 1 ? 2 : 1;
      const width = /[\uDC00-\uDFFF]/.test(after[run.to - 1]) && run.to - run.from > 1 ? 2 : 1;
      if (oldWidth !== width || before.slice(run.oldTo - width, run.oldTo) !== after.slice(run.to - width, run.to)) break;
      run.oldTo -= width; run.to -= width;
    }
  }
  const deleted = runs.reduce((n, run) => n + run.oldTo - run.oldFrom, 0);
  const added = runs.reduce((n, run) => n + run.to - run.from, 0);
  if (deleted && added && (deleted + added) / (before.length + after.length) > .6) {
    // A substantially rewritten block is easier to read as a single replacement.
    runs.splice(0, runs.length, { oldFrom: 0, oldTo: before.length, from: 0, to: after.length });
  }
  for (const run of runs) {
    const at = start + run.from;
    // Edge spaces stay on the unchanged side, so a fill never sticks out past the words.
    // Removed text keeps them: its widget renders them outside the strike (widgets.ts).
    if (run.from < run.to) { const [from, to] = trimSpace(after, run.from, run.to); inserted.push({ from: start + from, to: start + to }); }
    if (run.oldFrom < run.oldTo) {
      removed.push({ at, text: before.slice(run.oldFrom, run.oldTo) });
      const [from, to] = trimSpace(before, run.oldFrom, run.oldTo);
      baseRanges.push({ from, to });
    }
  }
  return { inserted, removed, baseRanges };
}

/** Narrow [from, to) past leading/trailing whitespace; a whitespace-only range stays whole. */
function trimSpace(text: string, from: number, to: number): [number, number] {
  let start = from, end = to;
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  return start < end ? [start, end] : [from, to];
}
