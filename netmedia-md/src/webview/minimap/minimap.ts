// Document minimap for the WYSIWYG editor, modelled on VS Code's editor minimap (renderCharacters off, showSlider
// mouseover): a canvas strip at the right edge, a translucent slider for the viewport, drag to scrub, click to jump,
// wheel scrolls the page. Display only: it reads the editor's layout and scrolls the window, never the document.
import type { Editor } from '@tiptap/core';
import { el } from '../menus/popup';
import { miniScale, type MiniScale } from './geometry';
import { measureDocument, type DocLayout } from './measure';
import { createThumbnails } from './thumbnail';
import { paintTile, readPalette, type Palette } from './paint';
import { scrollForPoint, scrollFromDrag, sliderLayout, visibleTiles, type ScrollState, type SliderLayout } from './scroll';

const QUICK = 150; // ms of quiet after an edit before re-measuring
const SLOW = 600; // … when the last measurement was expensive (very large documents)

interface Tile { canvas: HTMLCanvasElement; index: number }
interface Drag { pointerId: number; startY: number; startScroll: number; layout: SliderLayout }

export function mountMinimap(editor: Editor): () => void {
  const view = editor.view.dom as HTMLElement;
  const root = el('div', 'md-minimap');
  root.setAttribute('aria-hidden', 'true'); // a pointer shortcut; the page scrolls with the keyboard as usual
  const strip = el('div', 'md-minimap-content');
  const tiles: Tile[] = [0, 1].map(() => ({ canvas: el('canvas', 'md-minimap-tile'), index: -1 }));
  strip.append(...tiles.map(t => t.canvas));
  const slider = el('div', 'md-minimap-slider');
  const probe = el('span', 'md-minimap-probe');
  root.append(strip, slider, probe);
  document.body.append(root);

  let layout: DocLayout | undefined;
  let scale: MiniScale | undefined;
  let palette: Palette | undefined;
  let size = { width: 0, height: 0, dpr: 1 };
  let slow = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  let drag: Drag | undefined;
  const enabled = () => document.body.dataset.minimap !== 'off';

  const state = (scrollTop = window.scrollY): ScrollState => ({
    scrollTop, scrollHeight: layout?.scrollHeight ?? 0, viewportHeight: window.innerHeight,
    minimapHeight: size.height, scale: scale?.y ?? 0,
  });

  /** Slider and content offset from the current scroll; repaints a tile only when a new one scrolls into view. */
  const place = () => {
    frame = 0;
    if (!layout || !scale || !palette || !size.height) return;
    thumbnails.beginFrame();
    const s = state();
    const l = sliderLayout(s);
    slider.style.transform = `translateY(${l.sliderTop}px)`;
    slider.style.height = `${l.sliderHeight}px`;
    strip.style.transform = `translateY(${-l.contentTop}px)`;
    for (const index of visibleTiles(l.contentTop, size.height, size.height)) {
      const tile = tiles[index % 2];
      if (tile.index === index) continue;
      tile.index = index;
      tile.canvas.style.top = `${index * size.height}px`;
      paintTile(tile.canvas, index, size.height, layout, scale, palette, size.dpr, thumbnails);
    }
  };
  const schedulePlace = () => { if (!frame) frame = requestAnimationFrame(place); };
  const thumbnails = createThumbnails(() => {
    if (!root.isConnected) return;
    for (const tile of tiles) tile.index = -1;
    schedulePlace();
  });

  /** Re-measure and repaint: all layout reads first, then canvas writes. */
  const redraw = () => {
    timer = undefined;
    const on = enabled();
    root.hidden = !on;
    document.body.classList.toggle('md-minimap-on', on);
    if (!on) { layout = undefined; return; }
    const started = performance.now();
    layout = measureDocument(view);
    scale = miniScale(layout.bodyLineHeight, layout.bodyCharPx);
    palette = readPalette(probe);
    size = { width: root.clientWidth, height: root.clientHeight, dpr: window.devicePixelRatio || 1 };
    for (const tile of tiles) {
      tile.index = -1;
      tile.canvas.width = Math.max(1, Math.round(size.width * size.dpr));
      tile.canvas.height = Math.max(1, Math.round(size.height * size.dpr));
      tile.canvas.style.height = `${size.height}px`;
    }
    place();
    slow = performance.now() - started > 40;
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(redraw, slow ? SLOW : QUICK); };

  // Pointer: track click centres the viewport there and continues as a drag, like VS Code; capture keeps the drag outside.
  root.addEventListener('mousedown', e => e.preventDefault()); // keep the editor's caret and focus
  root.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !layout || !scale) return;
    e.preventDefault();
    e.stopPropagation();
    const y = e.clientY - root.getBoundingClientRect().top;
    let s = state();
    let l = sliderLayout(s);
    if (y < l.sliderTop || y > l.sliderTop + l.sliderHeight) {
      const to = scrollForPoint(y, l, s);
      window.scrollTo({ top: to, behavior: 'instant' });
      s = state(to);
      l = sliderLayout(s);
    }
    root.setPointerCapture(e.pointerId);
    drag = { pointerId: e.pointerId, startY: e.clientY, startScroll: s.scrollTop, layout: l };
    root.classList.add('md-minimap-active');
    schedulePlace();
  });
  root.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    window.scrollTo({ top: scrollFromDrag(drag.startScroll, e.clientY - drag.startY, drag.layout), behavior: 'instant' });
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag = undefined;
    root.classList.remove('md-minimap-active');
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
  root.addEventListener('lostpointercapture', end);
  // Wheel: no handler. A fixed element passes wheel scrolling to the page, as VS Code's minimap passes it to the editor.

  window.addEventListener('scroll', schedulePlace, { passive: true });
  window.addEventListener('md-settings', schedule);
  const resize = new ResizeObserver(schedule);
  resize.observe(view);
  resize.observe(root);
  const mutations = new MutationObserver(records => {
    if (records.some(r => r.type !== 'attributes' || (r.target instanceof SVGElement && r.target.closest('.md-preview-artwork')))) schedule();
  });
  mutations.observe(view, { childList: true, subtree: true, characterData: true, attributes: true });
  const imageLoaded = (e: Event) => { if (e.target instanceof HTMLImageElement) schedule(); };
  view.addEventListener('load', imageLoaded, true);
  // Theme switches change body classes and VS Code's variables on <html>; settings change data-minimap.
  const theme = new MutationObserver(() => { thumbnails.invalidateTheme(); schedule(); });
  theme.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-minimap', 'data-vscode-theme-kind'] });
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  void document.fonts?.ready.then(schedule);
  schedule();

  const dispose = () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    resize.disconnect();
    mutations.disconnect();
    view.removeEventListener('load', imageLoaded, true);
    theme.disconnect();
    window.removeEventListener('scroll', schedulePlace);
    window.removeEventListener('md-settings', schedule);
    document.body.classList.remove('md-minimap-on');
    root.remove();
  };
  editor.on('destroy', dispose);
  return dispose;
}
