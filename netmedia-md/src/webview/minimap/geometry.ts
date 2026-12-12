// Pure minimap geometry: measured document blocks (page px) → small character-block runs (minimap px), drawn like VS Code's
// minimap with renderCharacters off. One body line = MINI_LINE px tall, one body character ≈ 1px wide. No DOM access.

export type LeafKind = 'text' | 'heading' | 'code' | 'table' | 'quote';
export type BoxKind = 'box' | 'codeBand' | 'added' | 'removed' | 'changed' | 'moved';
export type RunKind = LeafKind | BoxKind;

/** A measured text block, in page px; `left` is relative to the editor column. */
export interface Leaf {
  top: number; left: number; width: number; height: number;
  text: string; kind: LeafKind;
  /** Average glyph width of this block's font, px. */
  charPx: number;
  lineHeight: number;
  padTop: number;
  /** Left padding before the text (code: the line-number gutter), px. */
  padLeft?: number;
  /** Code keeps its own line breaks and does not wrap. */
  pre?: boolean;
}

/** A non-text area (image, diagram, code background, change), in page px; `left` relative to the column. */
export interface Box { top: number; left: number; width: number; height: number; kind: BoxKind; image?: HTMLImageElement }

/** Fit the complete drawing inside its measured slot, including diagrams wider than the text column. */
export function diagramRun(box: Box, s: MiniScale, canvasWidth: number, aspect: number): Run {
  const slot = boxRun(box, s);
  const left = Math.max(s.inset, slot.x);
  const right = Math.min(canvasWidth - s.inset, slot.x + slot.w);
  const w = Math.max(0, Math.min(right - left, slot.h * aspect));
  const h = w / aspect;
  return { ...slot, x: left + (Math.max(0, right - left) - w) / 2, y: slot.y + (slot.h - h) / 2, w, h };
}

export interface Run { x: number; y: number; w: number; h: number; kind: RunKind }

/** px per page px on each axis, plus the left inset where the text column starts. */
export interface MiniScale { x: number; y: number; inset: number }

/** Minimap px per body line (VS Code: 2px per line with renderCharacters off). */
export const MINI_LINE = 2;
/** Part of a line slot the character blocks fill; the rest is the gap between lines. */
const FILL = 0.6;

export function miniScale(bodyLineHeight: number, bodyCharPx: number, inset = 6): MiniScale {
  return { y: MINI_LINE / Math.max(1, bodyLineHeight), x: 1 / Math.max(0.5, bodyCharPx), inset };
}

/** A word: start column and length within its line. */
export type Segment = [col: number, len: number];

/** Greedy word wrap into lines of at most `cols` columns (long words are split), as word segments per line. */
export function wrapWords(text: string, cols: number): Segment[][] {
  const width = Math.max(1, Math.floor(cols));
  const lines: Segment[][] = [];
  let line: Segment[] = [];
  let col = 0;
  for (const match of text.matchAll(/\S+/g)) {
    let len = match[0].length;
    if (col > 0 && col + 1 + len > width) { lines.push(line); line = []; col = 0; }
    while (len > width) {
      if (col > 0) { lines.push(line); line = []; col = 0; }
      lines.push([[0, width]]);
      len -= width;
    }
    const start = col > 0 ? col + 1 : 0;
    line.push([start, len]);
    col = start + len;
  }
  if (line.length || !lines.length) lines.push(line);
  return lines;
}

/** Code lines keep indentation and breaks: segments per source line. */
export function codeLines(text: string): Segment[][] {
  return text.replace(/\n$/, '').split('\n').map(line => Array.from(line.matchAll(/\S+/g), m => [m.index ?? 0, m[0].length] as Segment));
}

/** Lines of one block: wrapped to the block width, re-wrapped wider when the guess overshoots the rendered line count. */
export function leafLines(leaf: Leaf): Segment[][] {
  if (leaf.pre) return codeLines(leaf.text);
  const rendered = Math.max(1, Math.round((leaf.height - leaf.padTop) / Math.max(1, leaf.lineHeight)));
  const cols = Math.max(1, Math.floor(leaf.width / Math.max(0.5, leaf.charPx)));
  const lines = wrapWords(leaf.text, cols);
  return lines.length > rendered ? wrapWords(leaf.text, Math.ceil(cols * lines.length / rendered)) : lines;
}

/** Character-block runs for one block. */
export function leafRuns(leaf: Leaf, s: MiniScale): Run[] {
  const slot = leaf.lineHeight * s.y;
  const h = Math.max(0.5, slot * FILL);
  const glyph = leaf.charPx * s.x;
  const runs: Run[] = [];
  leafLines(leaf).forEach((line, i) => {
    const y = (leaf.top + leaf.padTop + i * leaf.lineHeight) * s.y + (slot - h) / 2;
    for (const [col, len] of line) runs.push({ x: s.inset + (leaf.left + (leaf.padLeft ?? 0)) * s.x + col * glyph, y, w: Math.max(0.5, len * glyph), h, kind: leaf.kind });
  });
  return runs;
}

export function boxRun(box: Box, s: MiniScale): Run {
  return { x: s.inset + box.left * s.x, y: box.top * s.y, w: Math.max(0.5, box.width * s.x), h: Math.max(0.5, box.height * s.y), kind: box.kind };
}

/** Index of the first item whose top is at or below `top` (items sorted by top). */
export function firstFrom(items: { top: number }[], top: number): number {
  let lo = 0, hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid].top < top) lo = mid + 1; else hi = mid;
  }
  return lo;
}
