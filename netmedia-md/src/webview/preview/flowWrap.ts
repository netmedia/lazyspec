// Balanced label wrapping for the flowchart layout: fewest lines, then the narrowest widest line, no orphan word. A port of wrap.php (the
// pruned search: it returns the same lines as trying every set of break positions, in far fewer steps).
// Exports: wrapBalanced()

type Span = (from: number, to: number) => number;

/** Balanced wrapping. Fewest lines that fit, then the narrowest widest line; a break after punctuation is preferred (score x 0.9) and a
 *  one-word last or first line is avoided (x 1.35, x 1.2). One word wider than maxWidth overflows instead of looping. */
export function wrapBalanced(words: string[], width: (line: string) => number, maxWidth: number): string[] {
  const total = words.length;
  const join = (from: number, to: number) => words.slice(from, to).join(' ');
  if (total < 2 || width(join(0, total)) <= maxWidth) return [join(0, total)];
  const cache = new Map<string, number>();
  const span: Span = (from, to) => {
    const key = from + ':' + to;
    let w = cache.get(key);
    if (w === undefined) cache.set(key, (w = width(join(from, to))));
    return w;
  };
  let count = 1, start = 0;
  const greedy = [0];
  for (let i = 1; i <= total; i++) {
    if (span(start, i) > maxWidth && i - 1 > start) { count++; start = i - 1; greedy.push(start); }
  }
  count = Math.min(count, total);
  const limit = pruneLimit(total, maxWidth, span);
  if (limit === null) { // a long label with one word wider than maxWidth: the lines of the first pass, no search
    greedy.push(total);
    return greedy.slice(1).map((end, i) => join(greedy[i], end));
  }
  const need = limit === Infinity ? [] : needLines(total, limit, span);
  let best: number[] | null = null, bestScore = Infinity;
  const walk = (breaks: number[], from: number) => {
    if (breaks.length === count - 1) {
      const cuts = [0, ...breaks, total];
      let widest = 0;
      for (let i = 0; i < count; i++) widest = Math.max(widest, span(cuts[i], cuts[i + 1]));
      let score = widest;
      if (widest > maxWidth) score += 1000; // only when a single word is too long
      if (breaks.some((b) => /[:;,.?!]$/.test(words[b - 1]))) score *= 0.9;
      if (total >= 3) {
        if (cuts[count] - cuts[count - 1] === 1) score *= 1.35;
        if (cuts[1] - cuts[0] === 1) score *= 1.2;
      }
      if (score < bestScore) { bestScore = score; best = cuts; }
      return;
    }
    const last = total - (count - 1 - breaks.length);
    const first = breaks.length ? breaks[breaks.length - 1] : 0;
    const left = count - 1 - breaks.length; // lines still to close after this one
    for (let b = from; b <= last; b++) {
      // a line over the limit, or words left that no longer fit in the lines left, cannot win
      if (limit !== Infinity && ((span(first, b) > limit && b - 1 > first) || need[b] > left)) continue;
      walk([...breaks, b], b + 1);
    }
  };
  walk([], 1);
  const cuts: number[] = best ?? [0, total];
  return cuts.slice(1).map((end, i) => join(cuts[i], end));
}

/** The line width the search may stay within, Infinity to try every set of break positions, or null for no search: every set that leaves a
 *  line over maxWidth scores 1000 or more, so dropping those cannot change the winner. One word wider than maxWidth keeps the full
 *  search up to 14 words, and a longer label is not searched. */
function pruneLimit(total: number, maxWidth: number, span: Span): number | null {
  let widest = 0;
  for (let i = 0; i < total; i++) widest = Math.max(widest, span(i, i + 1));
  if (widest <= maxWidth) return maxWidth * 1.62 < 1000 ? maxWidth : Infinity;
  return total > 14 ? null : Infinity;
}

/** Fewest lines for the words from each position to the end when no line may exceed `limit` (greedy is exact for lines in order). */
function needLines(total: number, limit: number, span: Span): number[] {
  const need = new Array<number>(total + 1).fill(0);
  for (let from = 0; from < total; from++) {
    let lines = 1, start = from;
    for (let i = from + 1; i <= total; i++) {
      if (span(start, i) > limit && i - 1 > start) { lines++; start = i - 1; }
    }
    need[from] = lines;
  }
  return need;
}
