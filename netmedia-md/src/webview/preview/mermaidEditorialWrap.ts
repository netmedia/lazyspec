// Text measuring and balanced label wrapping for the editorial flowchart pass.
// Depends: a laid-out SVG inside the document (getComputedTextLength) · Exports: measure(), wrapBalanced()

const NS = 'http://www.w3.org/2000/svg';

export function measure(owner: SVGGElement, str: string, font?: { size: number; weight: number }): number {
  const probe = owner.ownerDocument.createElementNS(NS, 'text');
  probe.textContent = str;
  if (font) probe.setAttribute('style', 'font-size:' + font.size + 'px;font-weight:' + font.weight);
  owner.append(probe);
  const width = (probe as SVGTextContentElement).getComputedTextLength();
  probe.remove();
  return width;
}

/** Balanced wrapping: fewest lines that fit, then the narrowest widest line; a break after punctuation is preferred
 *  and a one-word first or last line is avoided, so no label ends in a single orphan word. */
export function wrapBalanced(words: string[], width: (line: string) => number, maxWidth: number): string[] {
  const join = (a: number, b: number) => words.slice(a, b).join(' ');
  if (words.length < 2 || width(join(0, words.length)) <= maxWidth) return [join(0, words.length)];
  const cache = new Map<string, number>();
  const w = (a: number, b: number) => {
    const key = a + ':' + b;
    let value = cache.get(key);
    if (value === undefined) cache.set(key, (value = width(join(a, b))));
    return value;
  };
  let count = 1, start = 0;
  for (let i = 1; i <= words.length; i++) {
    if (w(start, i) > maxWidth && i - 1 > start) { count++; start = i - 1; }
  }
  count = Math.min(count, words.length);
  let best: number[] | undefined, bestScore = Infinity;
  const walk = (breaks: number[], from: number) => {
    if (breaks.length === count - 1) {
      const cuts = [0, ...breaks, words.length];
      let widest = 0, score = 0;
      for (let i = 0; i < count; i++) widest = Math.max(widest, w(cuts[i], cuts[i + 1]));
      score = widest;
      if (widest > maxWidth) score += 1000; // only when a single word is too long
      if (breaks.some((b) => /[:;,.?!]$/.test(words[b - 1]))) score *= 0.9;
      if (words.length >= 3) {
        if (cuts[count] - cuts[count - 1] === 1) score *= 1.35;
        if (cuts[1] - cuts[0] === 1) score *= 1.2;
      }
      if (score < bestScore) { bestScore = score; best = cuts; }
      return;
    }
    for (let b = from; b <= words.length - (count - 1 - breaks.length); b++) walk([...breaks, b], b + 1);
  };
  walk([], 1);
  const cuts = best ?? [0, words.length];
  return cuts.slice(1).map((end, i) => join(cuts[i], end));
}
