// Mermaid computes derived colours in JS. Resolve the editor tokens to opaque sRGB
// before handing them over, including translucent VS Code colours and CSS color-mix().
import { TOKENS, type Palette } from '../diagram/shapes/families';

export interface MermaidPalette {
  paper: string; surface: string; ink: string; line: string; border: string;
  accent: string; warning: string; font: string; series: string[]; fills: string[];
}

function mix(base: string, tint: string, fraction: number): string {
  return '#' + [1, 3, 5].map(i => {
    const a = parseInt(base.slice(i, i + 2), 16), b = parseInt(tint.slice(i, i + 2), 16);
    return Math.round(a + (b - a) * fraction).toString(16).padStart(2, '0');
  }).join('');
}

let context: CanvasRenderingContext2D | null | undefined;
const resolved = new Map<string, string>();
function color(value: string, fallback: string, background: string): string {
  if (!value) return fallback;
  if (/^#[\da-f]{6}$/i.test(value)) return value;
  const key = value + '|' + background;
  const previous = resolved.get(key);
  if (previous) return previous;
  if (!CSS.supports('color', value)) return fallback;
  if (context === undefined) {
    const pixel = document.createElement('canvas');
    pixel.width = pixel.height = 1;
    context = pixel.getContext('2d', { willReadFrequently: true });
  }
  if (!context) return fallback;
  context.fillStyle = background;
  context.fillRect(0, 0, 1, 1);
  context.fillStyle = value;
  context.fillRect(0, 0, 1, 1);
  const bytes = context.getImageData(0, 0, 1, 1).data;
  const rgb = '#' + [...bytes.slice(0, 3)].map(v => v.toString(16).padStart(2, '0')).join('');
  if (resolved.size >= 128) resolved.clear();
  resolved.set(key, rgb);
  return rgb;
}

export function mermaidPalette(scheme: Palette, live: boolean, preset: Record<string, unknown>, editorial: boolean): MermaidPalette {
  const t = TOKENS[scheme];
  const css = getComputedStyle(document.querySelector('.md-page') ?? document.body);
  const token = (name: string) => live ? css.getPropertyValue(name).trim() : '';
  const fallback = (name: string, value: string) => typeof preset[name] === 'string' ? preset[name] : value;
  const paper = color(token('--paper') || fallback('background', t.surface), t.surface, t.surface);
  const read = (key: string, fb: string) => color(token(key) || fb, paper, paper);
  const surface = read('--subtle', fallback('clusterBkg', t.subtle));
  const ink = read('--fg', fallback('primaryTextColor', t.fg));
  const line = read('--muted', fallback('lineColor', t.line));
  const border = read('--border-strong', fallback('primaryBorderColor', t.strong));
  const accent = read('--accent', editorial ? (scheme === 'dark' ? '#ff747c' : '#c92030') : t.accent);
  const warning = read('--warning', t.attention);
  const series = [accent, read('--important', t.data), read('--tip', scheme === 'dark' ? '#3fb950' : '#1a7f37'),
    warning, read('--caution', scheme === 'dark' ? '#f85149' : '#d1242f'), line];
  // Twelve distinct categorical fills, kept close enough to paper for one label ink.
  const fills = [0.20, 0.34].flatMap(weight => series.map(tint => mix(paper, tint, weight)));
  const sans = css.getPropertyValue('--sans').trim() || 'system-ui, sans-serif';
  return { paper, surface, ink, line, border, accent, warning, font: "'Inter', " + sans, series, fills };
}
