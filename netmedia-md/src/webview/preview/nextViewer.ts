// Next viewer (`mdEditor.diagramViewer: "next"`, body class `md-diagram-next`): the inline Mermaid preview behaves like a
// small map. A plain wheel scrolls the page, never the diagram (⌘/Ctrl+wheel zooms, handled by DiagramZoom); horizontal
// wheel pans a zoomed diagram; dragging pans it; a click without a drag only focuses the drawing. Classic mode
// is untouched: every handler checks the class per event, so the setting applies live. Display only, never edits.

export const nextMode = () => document.body.classList.contains('md-diagram-next');

const DRAG = 4;
const scrolls = (v: HTMLElement) => v.scrollWidth > v.clientWidth + 1 || v.scrollHeight > v.clientHeight + 1;

/** The element that scrolls the page around `from`: the nearest scrollable ancestor, else the document. Cached per
 *  viewport (a wheel fires up to 120 times a second; walking ancestors with getComputedStyle each time is wasted work). */
const scrollers = new WeakMap<HTMLElement, Element>();
export function pageScroller(from: HTMLElement): Element {
  const known = scrollers.get(from);
  if (known?.isConnected && known.contains(from)) return known;
  const found = findScroller(from);
  scrollers.set(from, found);
  return found;
}
function findScroller(from: HTMLElement): Element {
  for (let n = from.parentElement; n; n = n.parentElement) {
    const o = getComputedStyle(n).overflowY;
    if ((o === 'auto' || o === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
  }
  return document.scrollingElement ?? document.documentElement;
}

/** Wire the Next behaviour onto a preview viewport. `click` runs for a press that did not become a drag. */
export function installNextViewer(viewport: HTMLElement, signal: AbortSignal, click: () => void, active: () => boolean) {
  viewport.addEventListener('wheel', (e) => {
    if (!nextMode() || !active() || e.ctrlKey || e.metaKey || !e.cancelable) return;
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? viewport.clientHeight : 1;
    const dx = (e.shiftKey ? e.deltaY : e.deltaX) * unit;
    const dy = e.shiftKey ? 0 : e.deltaY * unit;
    e.preventDefault();
    if (dy) pageScroller(viewport).scrollBy({ top: dy, behavior: 'instant' });
    if (dx && scrolls(viewport)) viewport.scrollBy({ left: dx, behavior: 'instant' });
  }, { passive: false, signal });

  let press: { id: number; x: number; y: number; left: number; top: number; dragging: boolean } | null = null;
  viewport.addEventListener('pointerdown', (e) => {
    if (!nextMode() || !active() || e.button !== 0 || !e.isPrimary || e.defaultPrevented) return;
    if (e.target instanceof Element && e.target.closest('button, input, select, textarea, a, .md-diagram-minimap')) return;
    press = { id: e.pointerId, x: e.clientX, y: e.clientY, left: viewport.scrollLeft, top: viewport.scrollTop, dragging: false };
  }, { signal });
  viewport.addEventListener('pointermove', (e) => {
    if (!press || e.pointerId !== press.id) return;
    if (!press.dragging) {
      if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG || !scrolls(viewport)) return;
      press.dragging = true;
      viewport.setPointerCapture(e.pointerId);
      viewport.classList.add('md-diagram-panning');
    }
    e.preventDefault();
    viewport.scrollTo({ left: press.left + press.x - e.clientX, top: press.top + press.y - e.clientY, behavior: 'instant' });
  }, { signal });
  const end = (e: PointerEvent, cancelled: boolean) => {
    if (!press || e.pointerId !== press.id) return;
    const wasDrag = press.dragging;
    press = null;
    viewport.classList.remove('md-diagram-panning');
    if (viewport.hasPointerCapture(e.pointerId)) viewport.releasePointerCapture(e.pointerId);
    if (!wasDrag && !cancelled) click();
  };
  viewport.addEventListener('pointerup', (e) => end(e, false), { signal });
  viewport.addEventListener('pointercancel', (e) => end(e, true), { signal });
}
