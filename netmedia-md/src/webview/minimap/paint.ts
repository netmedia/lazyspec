// Minimap painting: theme colours resolved from VS Code's CSS variables, and one tile of the minimap drawn on a canvas
// (code and image areas, structure marks, character-block runs, change bands and gutter), or any region of it for
// the hover lens. devicePixelRatio aware; display only.
import { artworkSlot, boxRun, diagramRun, FITTED_HEADING_HEIGHT, firstFrom, leafBand, leafRuns, textDetail, type MiniScale, type Run, type RunKind } from './geometry';
import { layoutHeadingLabels, paintHeadingLabels, type LensHeadingStyle } from './lensHeadings';
import { fitHeading, type MeasureLensText } from './lensText';
import { diagramSketch, markShapes, type Shape, type ShapeColour } from './marks';
import type { MarkerPalette } from './markerPaint';
import type { ChangeKind } from '../changes/types';
import type { DocLayout } from './measure';
import type { CachedThumbnailLookup, ThumbnailLookup } from './thumbnail';

/** A one-pixel-wide mask, stretched and faded by CSS independently of the minimap tiles. */
export function paintExternalPulse(canvas: HTMLCanvasElement, height: number, bands: { top: number; height: number }[], dpr: number, accent: string) {
  canvas.width = 1;
  canvas.height = Math.max(1, Math.ceil(height * dpr));
  canvas.style.height = `${height}px`;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = accent;
  for (const band of bands) ctx.fillRect(0, Math.round(band.top * dpr), 1, Math.max(1, Math.round(band.height * dpr)));
}

type ChangeTone = ChangeKind | 'branch';
type PaletteColours = Record<RunKind | ShapeColour | ChangeTone, string> & MarkerPalette;
export type Palette = PaletteColours & { alpha: number; textAlpha: number; boxAlpha: number; changeAlpha: number };

const VARS: PaletteColours = {
  text: 'var(--vscode-editor-foreground, var(--fg))',
  heading: 'var(--vscode-textLink-foreground, var(--accent))',
  code: 'var(--vscode-textPreformat-foreground, var(--vscode-charts-orange, #d18616))',
  table: 'var(--vscode-charts-purple, var(--important))',
  quote: 'var(--vscode-descriptionForeground, var(--muted))',
  muted: 'var(--muted, var(--vscode-descriptionForeground))',
  box: 'var(--vscode-descriptionForeground, var(--muted))',
  raw: 'var(--vscode-descriptionForeground, var(--muted))',
  note: 'var(--note, var(--vscode-charts-blue))',
  tip: 'var(--tip, var(--vscode-charts-green))',
  important: 'var(--important, var(--vscode-charts-purple))',
  warning: 'var(--warning, var(--vscode-charts-yellow))',
  caution: 'var(--caution, var(--vscode-charts-red))',
  check: 'var(--check, var(--tip))',
  codeBand: 'var(--vscode-textCodeBlock-background, var(--code-bg, var(--subtle)))',
  added: 'var(--change-added)',
  removed: 'var(--change-removed)',
  changed: 'var(--change-changed)',
  moved: 'var(--change-moved)',
  branch: 'var(--change-branch)',
  selection: 'var(--vscode-editor-selectionBackground, #4488db70)',
  caret: 'var(--vscode-editorCursor-foreground, var(--fg))',
  find: 'var(--vscode-editor-findMatchHighlightBackground, #ea5c0052)',
  current: 'var(--vscode-editor-findMatchBackground, #ea5c0077)',
  findEdge: 'var(--vscode-editor-findMatchHighlightBorder, var(--warning-b))',
  currentEdge: 'var(--vscode-editor-findMatchBorder, var(--warning-b))',
  // Keep the theme's match hues legible on the strip even when its editor fills are translucent.
  findTick: 'rgb(from var(--vscode-minimap-findMatchHighlight, var(--vscode-editor-findMatchHighlightBackground, #ea5c00)) r g b)',
  currentTick: 'rgb(from var(--vscode-editor-findMatchBackground, #ea5c00) r g b)',
  broken: 'var(--vscode-editorError-foreground, var(--caution-b))',
  bookmark: 'var(--vscode-focusBorder, var(--accent))',
  paper: 'var(--paper)',
};

/** Resolve the palette through a probe element inside the minimap (so var() fallbacks and theme classes apply). */
export function* readPaletteSteps(probe: HTMLElement): Generator<void, Palette> {
  const resolve = (value: string) => { probe.style.color = value; return getComputedStyle(probe).color; };
  const colours = {} as PaletteColours;
  for (const key of Object.keys(VARS) as (keyof PaletteColours)[]) {
    colours[key] = resolve(VARS[key]);
    yield;
  }
  // minimap.foregroundOpacity is a colour whose alpha scales the drawn text (VS Code default: opaque).
  const alpha = colourAlpha(resolve('var(--vscode-minimap-foregroundOpacity, #000000ff)'));
  const hc = document.body.classList.contains('vscode-high-contrast') || document.body.classList.contains('vscode-high-contrast-light');
  return { ...colours, alpha, textAlpha: hc ? 1 : 0.6, boxAlpha: hc ? 0.5 : 0.22, changeAlpha: hc ? 0.56 : 0.46 };
}

/** Alpha of a computed CSS colour (`rgb(…)` is opaque; `rgba(r, g, b, a)` or `rgb(r g b / a)`). */
export function colourAlpha(colour: string): number {
  const m = colour.match(/^rgba?\(\s*[\d.]+[\s,]+[\d.]+[\s,]+[\d.]+\s*[,/]\s*([\d.]+)(%?)\s*\)$/);
  if (!m) return 1;
  const a = Number(m[1]) / (m[2] ? 100 : 1);
  return Number.isFinite(a) ? Math.max(0, Math.min(1, a)) : 1;
}

const CHANGE_GUTTER = 3;
const MIN_CHANGE_HEIGHT = 2;
// Branch, removed and added in one tick: at least a pixel each.
const MAX_CHANGE_TONES = 3;
// Branch history first, so working edits paint over it.
const CHANGE_TONES = ['branch', 'changed', 'moved', 'added', 'removed'] as const;

interface LensText { family: string; measure: MeasureLensText; heading: LensHeadingStyle }

/** Draw tile `index` (minimap content px [index·h, (index+1)·h)) into `canvas`, already sized to width × h × dpr. */
export function paintTile(canvas: HTMLCanvasElement, index: number, tileHeight: number, layout: DocLayout, s: MiniScale, p: Palette, dpr: number, thumbnail?: ThumbnailLookup, cached?: CachedThumbnailLookup) {
  paintRegion(canvas, index * tileHeight, tileHeight, layout, s, p, dpr, thumbnail, cached);
}

/** Draw minimap content px [top, top + tileHeight) at scale `s` into `canvas`, already sized to width × tileHeight × dpr. */
export function paintRegion(...args: Parameters<typeof paintRegionSteps>) {
  for (const _ of paintRegionSteps(...args)) { /* The small hover lens renders in its current frame. */ }
}

export function* paintRegionSteps(canvas: HTMLCanvasElement, top: number, tileHeight: number, layout: DocLayout, s: MiniScale, p: Palette, dpr: number, thumbnail?: ThumbnailLookup, cached?: CachedThumbnailLookup, lensText?: LensText) {
  const context = canvas.getContext('2d');
  if (!context) return;
  const ctx = context;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, -top * dpr);
  const from = top / s.y, to = (top + tileHeight) / s.y;
  const snap = (v: number) => Math.round(v * dpr) / dpr;
  function* fill(runs: { x: number; y: number; w: number; h: number }[], colour: string, alpha: number) {
    if (!runs.length) return;
    ctx.globalAlpha = alpha;
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (let i = 0; i < runs.length; i++) {
      if (i % 64 === 0) yield;
      const r = runs[i];
      ctx.rect(snap(r.x), snap(r.y), Math.max(1, Math.round(r.w * dpr)) / dpr, Math.max(1, Math.round(r.h * dpr)) / dpr);
    }
    ctx.fill();
  };
  const boxesIn = <T extends { top: number; height: number }>(boxes: T[], maxHeight: number) => {
    const out: T[] = [];
    for (let i = firstFrom(boxes, from - maxHeight); i < boxes.length && boxes[i].top < to; i++) if (boxes[i].top + boxes[i].height > from) out.push(boxes[i]);
    return out;
  };
  const tallest = (boxes: { height: number }[]) => boxes.reduce((m, b) => Math.max(m, b.height), 0);

  const width = canvas.width / dpr;
  const columnRight = Math.min(width, snap(s.inset + layout.columnWidth * s.x));
  const clipColumn = () => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, columnRight, tileHeight);
    ctx.clip();
  };
  const inView = boxesIn(layout.boxes, tallest(layout.boxes));
  const diagrams = boxesIn(layout.diagrams, tallest(layout.diagrams));
  clipColumn();
  yield* fill(inView.filter(b => b.kind === 'codeBand').map(b => boxRun(b, s)), p.codeBand, p.alpha);
  ctx.restore();

  const changeRuns: Record<ChangeTone, Run[]> = { branch: [], changed: [], moved: [], added: [], removed: [] };
  const changeTicks: Record<ChangeTone, Run[]> = { branch: [], changed: [], moved: [], added: [], removed: [] };
  // Query past the crop by the minimum height so an expanded band survives a tile or lens edge.
  const bleed = (MAX_CHANGE_TONES + 1 / dpr) / s.y;
  for (let i = firstFrom(layout.changes, from - layout.maxChangeHeight - bleed); i < layout.changes.length; i++) {
    yield;
    const change = layout.changes[i];
    if (change.top >= to + bleed) break;
    if (change.top + change.height <= from - bleed) continue;
    const scaledHeight = change.height * s.y;
    const h = Math.max(MIN_CHANGE_HEIGHT, change.part?.count ?? 0, scaledHeight);
    const y = Math.max(0, Math.min(change.top * s.y - (h - scaledHeight) / 2, layout.scrollHeight * s.y - h));
    const tone: ChangeTone = change.branch ? 'branch' : change.kind;
    if (!change.withinChangedBlock && change.block !== 'area') {
      const { index, count } = change.part ?? { index: 0, count: 1 };
      changeTicks[tone].push({ kind: 'box', x: 0, y: y + index * h / count, w: CHANGE_GUTTER, h: h / count });
    }
    if (change.block === 'gutter') continue;
    const fullWidth = change.block === 'full' || change.block === 'area';
    const x = fullWidth ? 0 : Math.max(CHANGE_GUTTER, s.inset + change.left * s.x);
    const right = fullWidth ? width : Math.min(columnRight, s.inset + (change.left + change.width) * s.x);
    changeRuns[tone].push({ kind: 'box', x, y, w: Math.max(0, right - x), h });
  }
  for (const tone of CHANGE_TONES) yield* fill(changeRuns[tone].filter(r => r.w > 0), p[tone], p.changeAlpha);

  clipColumn();
  const artworkWidth = Math.min(width, columnRight + s.inset);
  yield* fill(diagrams.map(b => artworkSlot(b, s, artworkWidth)).filter(r => r.w > 0), p.box, p.boxAlpha * p.alpha);
  // Structure marks: bands under the text, rules, grids and markers over it; images still loading get a dashed box.
  const shapes: Shape[] = [];
  for (const mark of boxesIn(layout.marks, tallest(layout.marks))) {
    yield;
    if (!lensText || mark.kind !== 'heading') {
      for (const shape of markShapes(mark, s)) shapes.push(shape);
    }
  }
  function* draw(list: Shape[]) {
    for (const sh of list) {
      yield;
      const colour = p[sh.colour];
      if (sh.style === 'fill') { yield* fill([sh], colour, sh.alpha * p.alpha); continue; }
      ctx.globalAlpha = sh.alpha * p.alpha;
      if (sh.style === 'tri') {
        ctx.fillStyle = colour;
        ctx.beginPath();
        ctx.moveTo(sh.x, sh.y); ctx.lineTo(sh.x + sh.w, sh.y + sh.h / 2); ctx.lineTo(sh.x, sh.y + sh.h);
        ctx.closePath();
        ctx.fill();
        continue;
      }
      const line = 1 / dpr;
      ctx.strokeStyle = colour;
      ctx.lineWidth = line;
      ctx.setLineDash?.(sh.style === 'dash' ? [2, 1.5] : []);
      ctx.strokeRect(snap(sh.x) + line / 2, snap(sh.y) + line / 2, Math.max(line, snap(sh.w) - line), Math.max(line, snap(sh.h) - line));
      ctx.setLineDash?.([]);
    }
  };
  yield* draw(shapes.filter(sh => sh.under));
  // Keep the entire slot visible even when the image is transparent, clipped or still loading.
  for (const box of inView) {
    yield;
    const image = box.image;
    if (box.kind !== 'box' || box.placeholder) continue;
    if (image && !(image.complete && image.naturalWidth > 0 && image.naturalHeight > 0)) {
      yield* draw(markShapes({ ...box, kind: 'pending' }, s));
      continue;
    }
    const slot = artworkSlot(box, s, artworkWidth);
    if (slot.w <= 0) continue;
    yield* fill([slot], p.box, p.boxAlpha * p.alpha);
    if (!image) continue;
    const r = diagramRun(box, s, artworkWidth, image.naturalWidth / image.naturalHeight);
    if (r.w <= 0 || r.h <= 0) continue;
    ctx.globalAlpha = p.alpha;
    try { ctx.drawImage(image, r.x, r.y, r.w, r.h); } catch { /* The slot stays visible if decoding fails. */ }
  }

  for (const box of diagrams) {
    yield;
    const surface = box.surface ?? box;
    const art = box.svg ? thumbnail?.(box.svg) : box.source ? cached?.(box.source) : undefined;
    if (art?.image) {
      const r = diagramRun(surface, s, artworkWidth, art.aspect);
      if (r.w > 0 && r.h > 0) {
        ctx.globalAlpha = p.alpha;
        ctx.drawImage(art.image, r.x, r.y, r.w, r.h);
        continue;
      }
    }
    const slot = artworkSlot(surface, s, artworkWidth);
    if (slot.w > 0) yield* draw(diagramSketch(slot));
  }

  const normal = new Map<string, Run[]>();
  const strong = new Map<string, Run[]>();
  const faded = new Map<string, Run[]>();
  const compact = new Map<string, Run[]>();
  const compactStrong = new Map<string, Run[]>();
  const compactFaded = new Map<string, Run[]>();
  const labels = lensText && layoutHeadingLabels(layout, s, top, tileHeight, columnRight, dpr, lensText.heading, lensText.measure);
  const detail = textDetail(s, layout.bodyLineHeight);
  const headingBleed = detail < 1 || lensText ? (FITTED_HEADING_HEIGHT + 1 / dpr) / s.y : 0;
  for (let i = firstFrom(layout.leaves, from - layout.maxLeafHeight - headingBleed); i < layout.leaves.length && layout.leaves[i].top < to + headingBleed; i++) {
    yield;
    const leaf = layout.leaves[i];
    const heading = leaf.kind === 'heading' && (detail < 1 || (!!lensText && !!leaf.heading));
    const bleed = heading ? headingBleed : 0;
    if (leaf.top + leaf.height <= from - bleed || leaf.top >= to + bleed) continue;
    if (labels?.has(leaf)) continue;
    const fade = detail < 1 && (leaf.kind === 'text' || leaf.kind === 'table' || leaf.kind === 'quote');
    const runs = heading ? [leafBand(leaf, s, FITTED_HEADING_HEIGHT)]
      : fade && detail <= 0.5 ? [leafBand(leaf, s)] : leafRuns(leaf, s);
    for (const run of runs) {
      const { kind } = run;
      const bold = kind === 'heading' || kind === 'code' || kind === 'table';
      const batch = fade ? (leaf.faded ? compactFaded : bold ? compactStrong : compact)
        : (leaf.faded ? faded : bold ? strong : normal);
      const colour = run.colour ?? p[leaf.faded && kind === leaf.kind ? 'quote' : kind];
      const list = batch.get(colour);
      if (list) list.push(run);
      else batch.set(colour, [run]);
    }
  }
  for (const [colour, runs] of compact) yield* fill(runs, colour, p.textAlpha * p.alpha * detail);
  for (const [colour, runs] of compactStrong) yield* fill(runs, colour, Math.min(1, p.textAlpha + 0.3) * p.alpha * detail);
  for (const [colour, runs] of compactFaded) yield* fill(runs, colour, p.textAlpha * 0.6 * p.alpha * detail);
  for (const [colour, runs] of normal) yield* fill(runs, colour, p.textAlpha * p.alpha);
  for (const [colour, runs] of strong) yield* fill(runs, colour, Math.min(1, p.textAlpha + 0.3) * p.alpha);
  for (const [colour, runs] of faded) yield* fill(runs, colour, p.textAlpha * 0.6 * p.alpha);
  yield* draw(shapes.filter(sh => !sh.under));
  if (labels?.size && lensText) paintHeadingLabels(ctx, labels, lensText.heading.colours);
  ctx.restore();

  if (lensText) {
    const font = `10px ${lensText.family}`;
    for (const box of [...inView, ...diagrams]) {
      if (!box.label) continue;
      const slot = artworkSlot(box, s, artworkWidth);
      const beside = width - slot.x - slot.w > 72;
      const x = snap(beside ? slot.x + slot.w + 5 : slot.x + (box.placeholder ? 8 : 3));
      const y = snap(slot.y + Math.min(slot.h / 2, 7));
      const label = fitHeading(box.label, width - x - 4, value => lensText.measure(font, value).width);
      if (!label) continue;
      ctx.font = font;
      ctx.textBaseline = 'middle';
      ctx.globalAlpha = 0.94;
      ctx.fillStyle = p.paper;
      ctx.fillRect(x - 2, y - 6, lensText.measure(font, label).width + 4, 12);
      ctx.globalAlpha = 1;
      ctx.fillStyle = p.quote;
      ctx.fillText(label, x, y);
    }
  }
  for (const tone of CHANGE_TONES) yield* fill(changeTicks[tone], p[tone], 1);
  ctx.globalAlpha = 1;
}
