// Cached canvas text measurements and single-line ellipsis for the hover lens.
type TextWidth = (text: string) => number;
const ELLIPSIS = '…';
const SEPARATOR = ' › ';

interface TextBox { width: number; left: number; right: number; ascent: number; descent: number }
export type MeasureLensText = (font: string, text: string) => TextBox;

export function cacheTextMetrics(ctx: CanvasRenderingContext2D | null): MeasureLensText {
  const boxes = new Map<string, TextBox>();
  if (ctx) ctx.textBaseline = 'middle';
  return (font, text) => {
    const key = `${font}\n${text}`;
    const cached = boxes.get(key);
    if (cached) return cached;
    if (ctx) ctx.font = font;
    const m = ctx?.measureText(text);
    const box = { width: m?.width ?? Array.from(text).length * 6,
      left: m?.actualBoundingBoxLeft ?? 0, right: m?.actualBoundingBoxRight ?? 0,
      ascent: m?.actualBoundingBoxAscent ?? 0, descent: m?.actualBoundingBoxDescent ?? 0 };
    if (boxes.size >= 512) boxes.clear();
    boxes.set(key, box);
    return box;
  };
}

/** Find the longest retained prefix (and, for paths, suffix) that fits. */
function fit(max: number, candidate: (length: number) => string, width: number, measure: TextWidth): string {
  let low = 0, high = max;
  let best = '';
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const text = candidate(mid);
    if (measure(text) <= width) { best = text; low = mid + 1; }
    else high = mid - 1;
  }
  return best;
}

export function fitHeading(text: string, width: number, measure: TextWidth): string {
  if (measure(text) <= width) return text;
  const chars = Array.from(text);
  return fit(chars.length - 1, n => chars.slice(0, n).join('').trimEnd() + ELLIPSIS, width, measure);
}

export function fitHeadingPath(parts: string[], width: number, measure: TextWidth): string {
  const path = parts.join(SEPARATOR);
  if (measure(path) <= width) return path;
  const start = parts[0] ?? '';
  const end = parts.at(-1) ?? '';
  if (parts.length > 2) {
    const ends = `${start} › … › ${end}`;
    if (measure(ends) <= width) return ends;
    const compact = `${start} … ${end}`;
    if (measure(compact) <= width) return compact;
  }
  const first = Array.from(start);
  const last = parts.length > 1 ? Array.from(end) : first.splice(Math.ceil(first.length / 2));
  const min = Math.min(first.length, last.length);
  const between = parts.length > 2 && measure(`${first[0]} › … › ${last.at(-1)}`) <= width ? ' › … › ' : ELLIPSIS;
  const prefix = (n: number) => {
    const text = first.slice(0, n).join('');
    return (parts.length > 1 && n < first.length && first[n] !== ' ' ? text.replace(/ \S*$/, '') : text).trimEnd();
  };
  const suffix = (n: number) => {
    const start = last.length - n;
    const text = last.slice(start).join('');
    return (parts.length > 1 && start > 0 && last[start - 1] !== ' ' ? text.replace(/^\S* /, '') : text).trimStart();
  };
  // Keep the current section's full name when the first heading can still supply context.
  const firstWord = start.split(' ', 1)[0];
  if (parts.length > 1 && measure(firstWord + between + end) <= width) {
    return fit(first.length, n => prefix(n) + between + end, width, measure);
  }
  return fit(first.length + last.length, n => {
    const pairs = Math.min(min, Math.floor(n / 2));
    const extra = n - pairs * 2;
    const a = pairs + (first.length >= last.length ? extra : 0);
    const b = n - a;
    return prefix(a) + (a && b ? between : ELLIPSIS) + suffix(b);
  }, width, measure);
}
