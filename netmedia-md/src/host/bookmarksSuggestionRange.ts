// Resolve exact Markdown source ranges and plan non-overlapping suggestion edits.
import { MAX_SUGGESTION_TEXT, type BookmarkAnchor, type Suggestion, type SuggestionSpan } from '../protocol';

type Located = SuggestionSpan & { stale: boolean };
const within = (value: number, length: number) => value >= 0 && value <= length;
const contextBefore = (source: string, from: number, prefix: string) => {
  let n = 0;
  while (n < prefix.length && source[from - 1 - n] === prefix[prefix.length - 1 - n]) n++;
  return n;
};
const contextAfter = (source: string, to: number, suffix: string) => {
  let n = 0;
  while (n < suffix.length && source[to + n] === suffix[n]) n++;
  return n;
};

export function locateSuggestion(source: string, { original, selector: { prefix, suffix }, position }: Suggestion): Located | undefined {
  const hint = position?.from;
  const full = prefix.length + suffix.length;
  const score = (from: number, to: number) => contextBefore(source, from, prefix) + contextAfter(source, to, suffix);
  if (hint !== undefined && full && source.startsWith(original, hint) && score(hint, hint + original.length) === full) {
    return { from: hint, to: hint + original.length, stale: false };
  }

  let best: Located | undefined;
  let points = 0;
  let ambiguous = false;
  const consider = (from: number, to: number, confidence: number, stale: boolean) => {
    if (confidence < points) return;
    if (confidence === points && best) {
      if (best.from !== from || best.to !== to) ambiguous = true;
      return;
    }
    best = { from, to, stale };
    points = confidence;
    ambiguous = false;
  };
  // Strong surrounding context can identify a changed passage even when the old
  // wording still appears elsewhere. Require a unique pair of boundaries.
  if ((prefix || hint === 0) && (suffix || position)) {
    const start = prefix ? source.indexOf(prefix) : 0;
    for (let at = start; at >= 0; at = prefix ? source.indexOf(prefix, at + 1) : -1) {
      const from = at + prefix.length;
      const to = suffix ? source.indexOf(suffix, from) : source.length;
      if (to < from || to - from > MAX_SUGGESTION_TEXT) continue;
      const second = suffix ? source.indexOf(suffix, to + 1) : -1;
      const stale = source.slice(from, to) !== original;
      if (stale && second >= 0 && second - from <= MAX_SUGGESTION_TEXT) continue;
      consider(from, to, full + (stale ? 1 : 2), stale);
      if (ambiguous && points === full + 2) break;
    }
  }
  for (let from = source.indexOf(original); from >= 0; from = source.indexOf(original, from + 1)) {
    const to = from + original.length;
    const context = score(from, to);
    if (!full || context) consider(from, to, context + (context === full ? 2 : 0), false);
    if (ambiguous && points === full + 2) break;
  }
  return ambiguous ? undefined : best;
}

export function suggestionAt(source: string, from: number, to: number, proposed: string, author: string): Suggestion | undefined {
  if (!within(from, source.length) || !within(to, source.length) || from >= to) return;
  const original = source.slice(from, to);
  return { original, proposed, author, position: { from, to },
    selector: { type: 'TextQuoteSelector', exact: original, prefix: source.slice(Math.max(0, from - 64), from), suffix: source.slice(to, to + 64) } };
}

/** Remember the first unique match for a sidecar that supplied only its exact quote. */
export function bindSuggestions() {
  const anchors = new WeakMap<Suggestion, Suggestion>();
  return (source: string, suggestion: Suggestion) => {
    if (suggestion.selector.prefix || suggestion.selector.suffix || suggestion.position) return suggestion;
    const previous = anchors.get(suggestion);
    if (previous) return previous;
    const range = locateSuggestion(source, suggestion);
    if (!range) return suggestion;
    const { from, to } = range;
    const bound = suggestionAt(source, from, to, suggestion.proposed, suggestion.author ?? '');
    if (!bound) return suggestion;
    bound.author = suggestion.author;
    anchors.set(suggestion, bound);
    return bound;
  };
}

export interface SuggestionEdit extends SuggestionSpan { id: string; text: string }
export function suggestionEdits(source: string, anchors: readonly BookmarkAnchor[]) {
  const edits: SuggestionEdit[] = [];
  let stale = 0, overlap = 0;
  for (const { id, suggestion } of anchors) {
    if (!suggestion) continue;
    const range = locateSuggestion(source, suggestion);
    if (!range || range.stale) stale++;
    else edits.push({ id, from: range.from, to: range.to, text: suggestion.proposed });
  }
  edits.sort((a, b) => a.from - b.from || a.to - b.to || a.id.localeCompare(b.id));
  let end = -1;
  return { stale, edits: edits.filter(edit => {
    if (edit.from < end) { overlap++; return false; }
    end = edit.to;
    return true;
  }), overlap };
}
