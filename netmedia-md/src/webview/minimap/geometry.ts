// Pure minimap geometry: measured document blocks (page px) → small character-block runs (minimap px), drawn like VS Code's
// minimap with renderCharacters off. One body line = MINI_LINE px tall, one body character ≈ 1px wide. No DOM access.

export type LeafKind = 'text' | 'heading' | 'code' | 'table' | 'quote' | 'raw' | 'muted' | Tone;
export type BoxKind = 'box' | 'codeBand';
export type RunKind = LeafKind | BoxKind;

/** A measured text block, in page px; `left` is relative to the editor column. */
export interface Leaf {
  top: number; left: number; width: number; height: number;
  text: string; kind: LeafKind;
  /** Plain text and document styling needed by the hover lens. */
  heading?: { text: string; level: number; padBottom: number; divider?: string };
  /** Average glyph width of this block's font, px. */
  charPx: number;
  lineHeight: number;
  padTop: number;
  /** Left padding before the text (code: the line-number gutter), px. */
  padLeft?: number;
  /** Code keeps its own line breaks and does not wrap. */
  pre?: boolean;
  /** Text of a done task: drawn faded. */
  faded?: boolean;
  /** Coloured ranges in text order, with offsets into `text` before wrapping. */
  colours?: ColourRange[];
}

export type Tone = 'note' | 'tip' | 'important' | 'warning' | 'caution';
export type RunColour = { colour: string } | { kind: Tone };
export interface ColourRange { start: number; end: number; style: RunColour }
export type MarkKind = 'heading' | 'list' | 'quote' | 'callout' | 'table' | 'hr' | 'props' | 'raw' | 'footnote' | 'math' | 'html' | 'toc'
  | 'bullet' | 'number' | 'task' | 'taskDone' | 'chevron' | 'pending' | 'preview' | 'directive' | 'empty';
/** A structure mark (quote rule, callout band, table grid, list marker …), page px; `left`, `cols` relative to the column. */
export interface Mark {
  top: number; left: number; width: number; height: number; kind: MarkKind;
  tone?: Tone;
  /** Table: column edges (page x, column-relative), row tops (page y) and the header row height. */
  cols?: number[]; rows?: number[]; head?: number;
}

/** A measured rectangle in page px, with its left edge relative to the editor column. */
export interface Bounds { top: number; left: number; width: number; height: number }
export interface Box extends Bounds { kind: BoxKind; image?: HTMLImageElement; label?: string; placeholder?: true }

/** Clip artwork slots to the canvas gutters, including diagrams wider than the text column. */
export function artworkSlot(box: Box, s: MiniScale, canvasWidth: number): Run {
  const slot = boxRun(box, s);
  const left = Math.max(s.inset, slot.x);
  const right = Math.min(canvasWidth - s.inset, slot.x + slot.w);
  return { ...slot, x: left, w: Math.max(0, right - left) };
}

/** Fit the complete drawing inside its measured slot. */
export function diagramRun(box: Box, s: MiniScale, canvasWidth: number, aspect: number): Run {
  const slot = artworkSlot(box, s, canvasWidth);
  const w = Math.min(slot.w, slot.h * aspect);
  const h = w / aspect;
  return { ...slot, x: slot.x + (slot.w - w) / 2, y: slot.y + (slot.h - h) / 2, w, h };
}

export interface Run { x: number; y: number; w: number; h: number; kind: RunKind; colour?: string }

/** px per page px on each axis, plus the left inset where the text column starts. */
export interface MiniScale { x: number; y: number; inset: number }

/** Minimap px per body line (VS Code: 2px per line with renderCharacters off). */
export const MINI_LINE = 2;
export const FITTED_HEADING_HEIGHT = 1.75;
/** Part of a line slot the character blocks fill; the rest is the gap between lines. */
const FILL = 0.6;

export function miniScale(bodyLineHeight: number, bodyCharPx: number, inset = 6): MiniScale {
  return { y: MINI_LINE / Math.max(1, bodyLineHeight), x: 1 / Math.max(0.5, bodyCharPx), inset };
}

/** Shrink the vertical scale so the whole document fits the minimap height; never enlarges. */
export function fitScale(s: MiniScale, scrollHeight: number, height: number): MiniScale {
  return height > 0 && scrollHeight * s.y > height ? { ...s, y: height / Math.max(1, scrollHeight) } : s;
}

/** The hover lens: the unfitted scale enlarged by `factor` on both axes. */
export function lensScale(s: MiniScale, factor: number): MiniScale {
  return { x: s.x * factor, y: s.y * factor, inset: s.inset * factor };
}

/** Leave near-natural strips intact. Below that, fade text to 28% of its usual opacity. */
export function textDetail(s: MiniScale, bodyLineHeight: number): number {
  const ratio = s.y / (MINI_LINE / Math.max(1, bodyLineHeight));
  return Math.max(0.28, Math.min(1, ratio / 0.95));
}

/** Estimate a block's ink width without wrapping or walking its words when the lines collapse. */
export function leafBand(leaf: Leaf, s: MiniScale, minHeight = 0.5): Run {
  const padLeft = leaf.padLeft ?? 0;
  const inkHeight = Math.max(0, leaf.height - leaf.padTop);
  const rows = Math.max(1, Math.round(inkHeight / leaf.lineHeight));
  const w = Math.max(0.5, Math.min(leaf.width - padLeft, leaf.text.length * leaf.charPx / rows) * s.x);
  const h = Math.max(minHeight, inkHeight * s.y);
  const y = Math.max(0, (leaf.top + leaf.padTop + inkHeight / 2) * s.y - h / 2);
  return { x: s.inset + (leaf.left + padLeft) * s.x, y, w, h, kind: leaf.kind };
}

/** A word: start column and length within its line, plus the source offset when needed for colour. */
export type Segment = [col: number, len: number, offset?: number];

/** Greedy word wrap into lines of at most `cols` columns (long words are split), as word segments per line. */
export function wrapWords(text: string, cols: number, offsets = false): Segment[][] {
  const width = Math.max(1, Math.floor(cols));
  const lines: Segment[][] = [];
  let line: Segment[] = [];
  let col = 0;
  for (const match of text.matchAll(/\S+/g)) {
    let len = match[0].length;
    let offset = match.index;
    if (col > 0 && col + 1 + len > width) { lines.push(line); line = []; col = 0; }
    while (len > width) {
      if (col > 0) { lines.push(line); line = []; col = 0; }
      lines.push([offsets ? [0, width, offset] : [0, width]]);
      len -= width;
      offset += width;
    }
    const start = col > 0 ? col + 1 : 0;
    line.push(offsets ? [start, len, offset] : [start, len]);
    col = start + len;
  }
  if (line.length || !lines.length) lines.push(line);
  return lines;
}

/** Code lines keep indentation and breaks: segments per source line. */
export function codeLines(text: string, offsets = false): Segment[][] {
  let offset = 0;
  return text.replace(/\n$/, '').split('\n').map(line => {
    const segments = Array.from(line.matchAll(/\S+/g), (m): Segment => offsets
      ? [m.index, m[0].length, offset + m.index]
      : [m.index, m[0].length]);
    offset += line.length + 1;
    return segments;
  });
}

/** Lines of one block: wrapped to the block width, re-wrapped wider when the guess overshoots the rendered line count. */
export function leafLines(leaf: Leaf): Segment[][] {
  const offsets = !!leaf.colours?.length;
  if (leaf.pre) return codeLines(leaf.text, offsets);
  const rendered = Math.max(1, Math.round((leaf.height - leaf.padTop) / Math.max(1, leaf.lineHeight)));
  const cols = Math.max(1, Math.floor(leaf.width / Math.max(0.5, leaf.charPx)));
  const lines = wrapWords(leaf.text, cols, offsets);
  return lines.length > rendered ? wrapWords(leaf.text, Math.ceil(cols * lines.length / rendered), offsets) : lines;
}

/** Character-block runs for one block. */
export function leafRuns(leaf: Leaf, s: MiniScale): Run[] {
  const slot = leaf.lineHeight * s.y;
  const h = Math.max(0.5, slot * FILL);
  const glyph = leaf.charPx * s.x;
  const runs: Run[] = [];
  const left = s.inset + (leaf.left + (leaf.padLeft ?? 0)) * s.x;
  const ranges = leaf.colours ?? [];
  let rangeIndex = 0;
  leafLines(leaf).forEach((line, i) => {
    const y = (leaf.top + leaf.padTop + i * leaf.lineHeight) * s.y + (slot - h) / 2;
    const add = (col: number, len: number, style?: RunColour) => {
      runs.push({ x: left + col * glyph, y, w: Math.max(0.5, len * glyph), h, kind: leaf.kind, ...style });
    };
    for (const [col, len, offset] of line) {
      if (offset === undefined) { add(col, len); continue; }
      const end = offset + len;
      let start = offset;
      while (start < end) {
        while (rangeIndex < ranges.length && ranges[rangeIndex].end <= start) rangeIndex++;
        const range = ranges[rangeIndex];
        const coloured = range && range.start <= start;
        const stop = Math.min(end, coloured ? range.end : (range?.start ?? end));
        add(col + start - offset, stop - start, coloured ? range.style : undefined);
        start = stop;
      }
    }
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
