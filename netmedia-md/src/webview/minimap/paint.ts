// Minimap painting: theme colours resolved from VS Code's CSS variables, and one tile of the minimap drawn on a canvas
// (code and image areas, character-block runs, track-changes tint and gutter). devicePixelRatio aware; display only.
import { boxRun, diagramRun, firstFrom, leafRuns, type Box, type MiniScale, type Run, type RunKind } from './geometry';
import type { DocLayout } from './measure';
import type { ThumbnailLookup } from './thumbnail';

export type Palette = Record<RunKind, string> & { alpha: number; textAlpha: number; boxAlpha: number };

const VARS: Record<RunKind, string> = {
  text: 'var(--vscode-editor-foreground, var(--fg))',
  heading: 'var(--vscode-textLink-foreground, var(--accent))',
  code: 'var(--vscode-textPreformat-foreground, var(--vscode-charts-orange, #d18616))',
  table: 'var(--vscode-charts-purple, var(--important))',
  quote: 'var(--vscode-descriptionForeground, var(--muted))',
  box: 'var(--vscode-descriptionForeground, var(--muted))',
  codeBand: 'var(--vscode-textCodeBlock-background, var(--code-bg, var(--subtle)))',
  added: 'var(--vscode-minimapGutter-addedBackground, var(--vscode-gitDecoration-addedResourceForeground, var(--tip)))',
  removed: 'var(--vscode-minimapGutter-deletedBackground, var(--vscode-gitDecoration-deletedResourceForeground, var(--caution)))',
  changed: 'var(--vscode-minimapGutter-modifiedBackground, var(--vscode-editorGutter-modifiedBackground, var(--accent)))',
  moved: 'var(--important)',
};

/** Resolve the palette through a probe element inside the minimap (so var() fallbacks and theme classes apply). */
export function readPalette(probe: HTMLElement): Palette {
  const resolve = (value: string) => { probe.style.color = value; return getComputedStyle(probe).color; };
  const colours = Object.fromEntries(Object.entries(VARS).map(([k, v]) => [k, resolve(v)])) as Record<RunKind, string>;
  // minimap.foregroundOpacity is a colour whose alpha scales the drawn text (VS Code default: opaque).
  const alpha = colourAlpha(resolve('var(--vscode-minimap-foregroundOpacity, #000000ff)'));
  const hc = document.body.classList.contains('vscode-high-contrast') || document.body.classList.contains('vscode-high-contrast-light');
  return { ...colours, alpha, textAlpha: hc ? 1 : 0.6, boxAlpha: hc ? 0.5 : 0.22 };
}

/** Alpha of a computed CSS colour (`rgb(…)` is opaque; `rgba(r, g, b, a)` or `rgb(r g b / a)`). */
export function colourAlpha(colour: string): number {
  const m = colour.match(/^rgba?\(\s*[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+\s*[,/]\s*([\d.]+)(%?)\s*\)$/);
  if (!m) return 1;
  const a = Number(m[1]) / (m[2] ? 100 : 1);
  return Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1;
}

const GUTTER = 2;

/** Draw tile `index` (minimap content px [index·h, (index+1)·h)) into `canvas`, already sized to width × h × dpr. */
export function paintTile(canvas: HTMLCanvasElement, index: number, tileHeight: number, layout: DocLayout, s: MiniScale, p: Palette, dpr: number, thumbnail?: ThumbnailLookup) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const top = index * tileHeight;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, -top * dpr);
  const from = top / s.y, to = (top + tileHeight) / s.y;
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  const fill = (runs: Run[], colour: string, alpha: number) => {
    if (!runs.length) return;
    ctx.globalAlpha = alpha * p.alpha;
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (const r of runs) ctx.rect(snap(r.x), snap(r.y), Math.max(1, Math.round(r.w * dpr)) / dpr, Math.max(1, Math.round(r.h * dpr)) / dpr);
    ctx.fill();
  };
  const boxesIn = <T extends Box>(boxes: T[], maxHeight: number) => {
    const out: T[] = [];
    for (let i = firstFrom(boxes, from - maxHeight); i < boxes.length && boxes[i].top < to; i++) if (boxes[i].top + boxes[i].height > from) out.push(boxes[i]);
    return out;
  };
  const tallest = (boxes: Box[]) => boxes.reduce((m, b) => Math.max(m, b.height), 0);

  const inView = boxesIn(layout.boxes, tallest(layout.boxes));
  const loaded = (b: Box) => !!b.image?.complete && b.image.naturalWidth > 0 && b.image.naturalHeight > 0;
  const areas = inView.filter(b => !loaded(b)).map(b => boxRun(b, s));
  fill(areas.filter(r => r.kind === 'codeBand'), p.codeBand, 1);
  fill(areas.filter(r => r.kind === 'box'), p.box, p.boxAlpha);
  // Images: the picture itself, scaled like a diagram (fitted to its slot); a grey box until it has loaded.
  for (const box of inView) {
    const image = box.image;
    if (!image || !loaded(box)) continue;
    const r = diagramRun(box, s, canvas.width / dpr, image.naturalWidth / image.naturalHeight);
    if (r.w <= 0 || r.h <= 0) continue;
    ctx.globalAlpha = p.alpha;
    try { ctx.drawImage(image, r.x, r.y, r.w, r.h); } catch { fill([r], p.box, p.boxAlpha); }
  }

  for (const box of boxesIn(layout.diagrams, tallest(layout.diagrams))) {
    const diagram = box;
    const art = diagram.svg ? thumbnail?.(diagram.svg, `${box.width}:${box.height}:${canvas.width}:${dpr}`) : undefined;
    const r = diagramRun(box, s, canvas.width / dpr, art?.aspect ?? box.width / box.height);
    if (r.w <= 0 || r.h <= 0) continue;
    if (art?.image) {
      ctx.globalAlpha = p.alpha;
      ctx.drawImage(art.image, r.x, r.y, r.w, r.h);
    } else {
      fill([r], p.box, p.boxAlpha);
    }
  }

  const byKind = new Map<RunKind, Run[]>();
  for (let i = firstFrom(layout.leaves, from - layout.maxLeafHeight); i < layout.leaves.length && layout.leaves[i].top < to; i++) {
    const leaf = layout.leaves[i];
    if (leaf.top + leaf.height <= from) continue;
    const list = byKind.get(leaf.kind) ?? [];
    for (const run of leafRuns(leaf, s)) list.push(run);
    byKind.set(leaf.kind, list);
  }
  for (const [kind, runs] of byKind) fill(runs, p[kind], kind === 'heading' || kind === 'code' || kind === 'table' ? Math.min(1, p.textAlpha + 0.3) : p.textAlpha);

  // Changed words take the change colour where text was drawn (source-atop), then every change marks the left gutter.
  const inline = boxesIn(layout.inlineChanges, tallest(layout.inlineChanges)).map(b => boxRun(b, s));
  ctx.globalCompositeOperation = 'source-atop';
  for (const kind of ['added', 'removed'] as const) fill(inline.filter(r => r.kind === kind), p[kind], 1);
  ctx.globalCompositeOperation = 'source-over';
  const gutter = boxesIn(layout.changes, tallest(layout.changes)).map(b => ({ ...boxRun(b, s), x: 0, w: GUTTER, h: Math.max(2, b.height * s.y) }));
  for (const kind of ['changed', 'moved', 'added', 'removed'] as const) fill(gutter.filter(r => r.kind === kind), p[kind], 1);
  ctx.globalAlpha = 1;
}
