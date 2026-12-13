// Pure scroll ↔ minimap mapping, the same proportional model as VS Code's MinimapLayout: when the scaled document is taller
// than the minimap, the slider runs the full minimap height and the minimap content scrolls along. No DOM access.

export interface ScrollState {
  scrollTop: number;
  scrollHeight: number;
  viewportHeight: number;
  /** Visible minimap height, px. */
  minimapHeight: number;
  /** Minimap px per page px. */
  scale: number;
}

export interface SliderLayout {
  sliderTop: number;
  sliderHeight: number;
  /** Minimap content px shown at the minimap's top edge (0 while the whole document fits). */
  contentTop: number;
  /** Slider px per scrolled page px: a drag of d px scrolls d / ratio. */
  ratio: number;
  maxScroll: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const MIN_SLIDER = 4;

export function sliderLayout(s: ScrollState): SliderLayout {
  const maxScroll = Math.max(0, s.scrollHeight - s.viewportHeight);
  const top = clamp(s.scrollTop, 0, maxScroll);
  const content = s.scrollHeight * s.scale;
  const sliderHeight = Math.min(s.minimapHeight, Math.max(MIN_SLIDER, s.viewportHeight * s.scale));
  const maxSliderTop = Math.max(0, Math.min(s.minimapHeight, content) - sliderHeight);
  const ratio = maxScroll > 0 ? maxSliderTop / maxScroll : 0;
  const sliderTop = top * ratio;
  const contentTop = clamp(top * s.scale - sliderTop, 0, Math.max(0, content - s.minimapHeight));
  return { sliderTop, sliderHeight, contentTop, ratio, maxScroll };
}

/** Scroll position after dragging the slider by `delta` px from where the drag started. */
export function scrollFromDrag(startScroll: number, delta: number, layout: SliderLayout): number {
  if (!layout.ratio) return clamp(startScroll, 0, layout.maxScroll);
  return Math.round(clamp(startScroll + delta / layout.ratio, 0, layout.maxScroll));
}

/** Scroll position that centres the viewport on the page point under minimap y (track click). */
export function scrollForPoint(y: number, layout: SliderLayout, s: ScrollState): number {
  const page = (y + layout.contentTop) / Math.max(1e-6, s.scale);
  return Math.round(clamp(page - s.viewportHeight / 2, 0, layout.maxScroll));
}

/** Indexes of the fixed-height tiles that cover the visible minimap content. */
export function visibleTiles(contentTop: number, minimapHeight: number, tileHeight: number): number[] {
  const first = Math.max(0, Math.floor(contentTop / tileHeight));
  const last = Math.max(first, Math.floor((contentTop + minimapHeight - 1) / tileHeight));
  return Array.from({ length: last - first + 1 }, (_, i) => first + i);
}
