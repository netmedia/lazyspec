// Text width of a label in Inter from the shared metrics table (interMetrics.json, written by the Guide's generate-mermaid-metrics.mjs from
// one measuring run, next to the PHP table): advances and kerning at weights 400, 600 and 700, never the browser, so the TypeScript layout and the
// Guide renderer wrap and size labels identically. A port of metrics.php.
// Exports: textWidth(), textCovered()
import raw from './interMetrics.json';

interface Table { adv: Map<number, number>; kern: Map<number, number> }
interface Metrics { unit: number; fold: Map<number, number>; weights: Record<number, Table> }

type Compact = { unit: number; fold: number[]; [weight: number]: { adv: number[]; kern: Record<string, number[]> } };
const WEIGHTS = [400, 600, 700];
let cache: Metrics | undefined;

function metrics(): Metrics {
  if (cache) return cache;
  const data = raw as unknown as Compact;
  const pairs = (flat: number[]) => { const out = new Map<number, number>(); for (let i = 0; i < flat.length; i += 2) out.set(flat[i], flat[i + 1]); return out; };
  const weights: Record<number, Table> = {};
  for (const w of WEIGHTS) {
    const kern = new Map<number, number>();
    for (const [first, list] of Object.entries(data[w].kern)) for (let i = 0; i < list.length; i += 2) kern.set(Number(first) * 65536 + list[i], list[i + 1]);
    weights[w] = { adv: pairs(data[w].adv), kern };
  }
  return (cache = { unit: data.unit, fold: pairs(data.fold), weights });
}

/** The measured weight nearest to the asked one. */
const nearest = (weight: number): number => WEIGHTS.reduce((a, c) => (Math.abs(c - weight) < Math.abs(a - weight) ? c : a));

/** True when every character of the text has a measured width (Latin, Latin-1, Latin Extended-A and common punctuation). */
export function textCovered(text: string): boolean {
  const adv = metrics().weights[400].adv;
  for (const ch of text) if (!adv.has(ch.codePointAt(0)!)) return false;
  return true;
}

/** Width in px of one line at a font size and weight, kerning included. A character without metrics counts as "n"; CJK as one em. */
export function textWidth(text: string, size: number, weight = 400): number {
  const m = metrics();
  const { adv, kern } = m.weights[nearest(weight)];
  const fallback = adv.get(110)!;
  let units = 0;
  let previous: number | null = null;
  for (const ch of text) {
    const point = ch.codePointAt(0)!;
    units += adv.get(point) ?? (point >= 0x2e80 ? m.unit : fallback);
    if (previous !== null) {
      units += kern.get(previous * 65536 + point)
        ?? kern.get((m.fold.get(previous) ?? previous) * 65536 + (m.fold.get(point) ?? point)) ?? 0;
    }
    previous = point;
  }
  return (units * size) / m.unit;
}
