// Minimap for a zoomed Mermaid diagram (inline Next viewer and the expanded viewer): a still copy of the drawing in its own
// shadow root (the renderer's ids and styles stay isolated) with a frame for the visible part. Shown only while the
// diagram overflows its viewport; pointer down or drag on it scrolls the viewport there. Display only.
import { el } from '../menus/popup';

export interface ScrollBox { left: number; top: number; width: number; height: number; scrollWidth: number; scrollHeight: number }
export interface Fraction { x: number; y: number; w: number; h: number }

const clamp = (v: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));

/** The visible part of the scroll area as fractions of its full size (0…1). */
export function viewRect(s: ScrollBox): Fraction {
  const sw = Math.max(1, s.scrollWidth), sh = Math.max(1, s.scrollHeight);
  const w = clamp(s.width / sw), h = clamp(s.height / sh);
  return { x: clamp(s.left / sw, 0, 1 - w), y: clamp(s.top / sh, 0, 1 - h), w, h };
}

/** Scroll position that centres the view on a point given as fractions of the full area. */
export function scrollTo(s: ScrollBox, fx: number, fy: number): { left: number; top: number } {
  return {
    left: Math.round(clamp(fx * s.scrollWidth - s.width / 2, 0, Math.max(0, s.scrollWidth - s.width))),
    top: Math.round(clamp(fy * s.scrollHeight - s.height / 2, 0, Math.max(0, s.scrollHeight - s.height))),
  };
}

const box = (v: HTMLElement): ScrollBox => ({ left: v.scrollLeft, top: v.scrollTop, width: v.clientWidth, height: v.clientHeight, scrollWidth: v.scrollWidth, scrollHeight: v.scrollHeight });
const STILL = '<style>:host{display:block}svg{display:block;width:100%;height:100%;max-width:none}*{animation:none!important}</style>';

export class Minimap {
  readonly dom = el('div', 'md-diagram-minimap');
  private art = el('div', 'md-diagram-minimap-art');
  private frame = el('div', 'md-diagram-minimap-frame');
  private shown: SVGSVGElement | null = null;

  constructor(private viewport: HTMLElement, private artwork: () => SVGSVGElement | null, signal: AbortSignal,
    private enabled: () => boolean = () => true, private followPage = false) {
    this.dom.hidden = true;
    this.dom.setAttribute('aria-hidden', 'true'); // a pointer shortcut; keyboard users pan with the viewport's own keys
    this.art.attachShadow({ mode: 'open' });
    this.dom.append(this.art, this.frame);
    viewport.addEventListener('scroll', () => this.update(), { passive: true, signal });
    if (followPage) {
      window.addEventListener('scroll', () => { if (this.onPage()) this.update(); }, { passive: true, signal });
      window.addEventListener('resize', () => this.update(), { passive: true, signal });
    }
    const jump = (e: PointerEvent) => {
      const r = this.dom.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const { scroll, page } = this.bounds();
      const to = scrollTo(scroll, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
      if (page) window.scrollTo({ top: window.scrollY + page.top + to.top, behavior: 'instant' });
      viewport.scrollTo({ left: to.left, ...(page ? {} : { top: to.top }), behavior: 'instant' });
    };
    this.dom.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      this.dom.setPointerCapture(e.pointerId);
      jump(e);
    }, { signal });
    this.dom.addEventListener('pointermove', (e) => { if (this.dom.hasPointerCapture(e.pointerId)) jump(e); }, { signal });
    this.dom.addEventListener('pointerup', (e) => {
      if (this.dom.hasPointerCapture(e.pointerId)) viewport.dispatchEvent(new Event('md-diagram-pan'));
    }, { signal });
    this.dom.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); }, { signal });
  }

  private onPage() {
    return this.followPage && this.viewport.clientHeight > window.innerHeight + 1
      && this.viewport.scrollHeight <= this.viewport.clientHeight + 1;
  }

  private bounds() {
    const scroll = box(this.viewport);
    const page = this.onPage() ? this.viewport.getBoundingClientRect() : null;
    if (page) {
      scroll.top = Math.max(0, -page.top);
      scroll.height = Math.max(0, Math.min(page.bottom, window.innerHeight) - Math.max(page.top, 0));
    }
    return { scroll, page };
  }

  /** Re-read the viewport (after scroll, zoom or a new drawing). */
  update() {
    const svg = this.artwork();
    const { scroll: s, page } = this.bounds();
    const overflow = !!svg && this.enabled() && s.height > 0 && (s.scrollWidth > s.width + 1 || s.scrollHeight > s.height + 1);
    this.dom.hidden = !overflow;
    if (!overflow || !svg) return;
    if (svg !== this.shown) {
      this.shown = svg;
      const copy = svg.cloneNode(true) as SVGSVGElement;
      copy.removeAttribute('width');
      copy.removeAttribute('height');
      copy.removeAttribute('style');
      copy.setAttribute('preserveAspectRatio', 'none');
      this.art.shadowRoot!.innerHTML = STILL;
      this.art.shadowRoot!.append(copy);
    }
    const f = viewRect(s);
    const ratio = s.scrollHeight / Math.max(1, s.scrollWidth);
    const width = ratio > 1 ? Math.max(48, Math.round(120 / ratio)) : 160;
    this.dom.style.width = `${width}px`;
    this.dom.style.height = `${Math.max(48, Math.min(120, Math.round(width * ratio)))}px`;
    this.dom.style.bottom = page ? `${Math.max(10, page.bottom - window.innerHeight + 10)}px` : '';
    Object.assign(this.frame.style, { left: `${f.x * 100}%`, top: `${f.y * 100}%`, width: `${f.w * 100}%`, height: `${f.h * 100}%` });
  }
}
