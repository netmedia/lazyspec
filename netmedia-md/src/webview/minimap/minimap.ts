// Document minimap for the WYSIWYG editor, modelled on VS Code's editor minimap (renderCharacters off, showSlider
// mouseover): a canvas strip at the right edge, a translucent slider for the viewport, drag to scrub, click to jump,
// wheel scrolls the page. The whole document always fits the strip's height; hovering it shows a zoom lens of the part
// under the pointer. Display only: it reads the editor's layout and scrolls the window, never the document.
import type { Editor, EditorEvents } from '@tiptap/core';
import { scheduleWork } from '../deferredWork';
import { patchTile } from './tileBand';
import { ParagraphMeasurements } from './textEdits';
import { changesKey } from '../changes/plugin';
import { mountBookmarks } from '../bookmarks/bookmarks';
import { el } from '../menus/popup';
import { mountMinimapRoom } from '../settings';
import { fitScale, miniScale, textDetail, type MiniScale } from './geometry';
import { stripColumn } from './lens';
import { mountLens } from './lensView';
import { paintStripMarkers, sameStripMarkers } from './markerPaint';
import { measureDocumentSteps, type DocLayout } from './measure';
import { MARKER_SELECTOR, measureSelection, type Marker, type SelectionMarkers } from './measureMarkers';
import { createCachedThumbnails } from './cachedThumbnails';
import { createThumbnails } from './thumbnail';
import { paintRegionSteps, readPaletteSteps, type Palette } from './paint';
import { scrollForPoint, scrollFromDrag, sliderLayout, visibleTiles, type ScrollState, type SliderLayout } from './scroll';
import { getStripMapping, publishStripMapping, type StripProjection } from './stripMapping';

const QUICK = 150; // ms of quiet after an edit before re-measuring
const SLOW = 600; // … when rebuilding large layouts; stable paragraph patches stay on QUICK

const LARGE_LAYOUT = 1_000;

interface Tile { canvas: HTMLCanvasElement; index: number; cancel?: () => void }
interface Drag { pointerId: number; startY: number; startScroll: number; layout: SliderLayout }

const pulseSurfaces = new WeakMap<HTMLElement, HTMLElement>();
export const minimapPulseSurface = (view: HTMLElement) => pulseSurfaces.get(view);

export function mountMinimap(editor: Editor): () => void {
  const view = editor.view.dom as HTMLElement;
  const root = el('div', 'md-minimap');
  root.setAttribute('aria-hidden', 'true'); // a pointer shortcut; the page scrolls with the keyboard as usual
  const strip = el('div', 'md-minimap-content');
  pulseSurfaces.set(view, strip);
  const tiles: Tile[] = [0, 1].map(() => ({ canvas: el('canvas', 'md-minimap-tile'), index: -1 }));
  const stripMarks = el('canvas', 'md-minimap-landmarks');
  const notch = el('div', 'md-minimap-caret');
  notch.hidden = true;
  strip.append(...tiles.map(t => t.canvas), stripMarks, notch);
  const slider = el('div', 'md-minimap-slider');
  const probe = el('span', 'md-minimap-probe');
  root.append(strip, slider, probe);
  document.body.append(root);
  const room = mountMinimapRoom(root);
  const enabled = () => document.body.dataset.minimap !== 'off';
  root.hidden = !enabled();
  if (enabled()) root.setAttribute('aria-busy', 'true');
  room.update(enabled());

  let layout: DocLayout | undefined;
  let scale: MiniScale | undefined;
  let projection: StripProjection | undefined;
  let natural: MiniScale | undefined;
  let stripRect: DOMRect | undefined;
  let palette: Palette | undefined;
  let paletteDirty = true;
  let selection: SelectionMarkers = { ranges: [] };
  let selectionTimer: ReturnType<typeof setTimeout> | undefined;
  let stripMarkers: Marker[] = [];
  let documentMarkers: Marker[] = [];
  let maxMarkerHeight = 0;
  let size = { width: 0, height: 0, dpr: 1 };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = 0;
  let contentTop = 0;
  let drag: Drag | undefined;
  let cancelMeasure: (() => void) | undefined;
  let measured = new ParagraphMeasurements();
  const dirtyParagraphs = new Set<Element>();
  let fullMeasurement = true;

  const state = (scrollTop = window.scrollY): ScrollState => ({
    scrollTop, scrollHeight: layout?.scrollHeight ?? 0, viewportHeight: window.innerHeight,
    minimapHeight: size.height, scale: scale?.y ?? 0,
  });

  /** Slider and content offset from the current scroll; repaints a tile only when a new one scrolls into view. */
  const place = () => {
    frame = 0;
    if (!layout || !scale || !projection || !palette || !size.height) return;
    thumbnails.beginFrame();
    const s = state();
    const l = sliderLayout(s);
    slider.style.transform = `translateY(${l.sliderTop}px)`;
    slider.style.height = `${l.sliderHeight}px`;
    if (contentTop !== l.contentTop) {
      contentTop = l.contentTop;
      strip.style.transform = `translateY(${-contentTop}px)`;
      lens.schedule();
    }
    lens.scroll(s.scrollTop, s.viewportHeight);
    for (const index of visibleTiles(l.contentTop, size.height, size.height)) {
      const tile = tiles[index % 2];
      if (tile.index === index) continue;
      tile.cancel?.();
      tile.index = index;
      const buffer = document.createElement('canvas');
      const height = size.height;
      buffer.width = Math.max(1, Math.round(size.width * size.dpr));
      buffer.height = Math.max(1, Math.round(height * size.dpr));
      const painting = paintRegionSteps(buffer, index * height, height, layout, scale, palette, size.dpr, thumbnails, cachedThumbnails.lookup);
      tile.cancel = scheduleWork((function* () {
        yield* painting;
        buffer.className = tile.canvas.className;
        buffer.style.top = `${index * height}px`;
        buffer.style.height = `${height}px`;
        tile.canvas.replaceWith(buffer);
        tile.canvas = buffer;
        tile.cancel = undefined;
        root.removeAttribute('aria-busy');
      })(), 'minimap');
    }
    const published = getStripMapping(view);
    if (published?.projection !== projection || published.contentTop !== contentTop) {
      publishStripMapping(view, { projection, contentTop });
    }
  };
  const schedulePlace = () => { if (!frame) frame = requestAnimationFrame(place); };
  const thumbnails = createThumbnails(() => {
    if (!root.isConnected) return;
    for (const tile of tiles) tile.index = -1;
    schedulePlace();
  });
  const cachedThumbnails = createCachedThumbnails(() => {
    if (!root.isConnected || !layout) return;
    for (const tile of tiles) tile.index = -1;
    schedulePlace();
    lens.refresh();
  });
  const lens = mountLens(root, view, () => !drag && layout && scale && natural && palette && stripRect && size.height
    ? { layout, scale, natural, palette, stripRect, contentTop, dpr: size.dpr, selection, maxMarkerHeight } : undefined,
  cachedThumbnails.lookup);

  const readSelection = () => {
    clearTimeout(selectionTimer);
    selectionTimer = undefined;
    if (layout) selection = measureSelection(editor.view, layout.columnLeft - window.scrollX, window.scrollY);
  };
  const positionNotch = () => {
    const caret = selection.caret;
    notch.hidden = !caret;
    if (caret && scale) {
      const y = Math.max(0, Math.min(size.height - 2, (caret.top + caret.height / 2) * scale.y - 1));
      notch.style.transform = `translateY(${y}px)`;
    }
  };
  const scheduleSelection = () => {
    clearTimeout(selectionTimer);
    selectionTimer = setTimeout(() => {
      readSelection();
      positionNotch();
      lens.updateOverlay();
    }, 24);
  };

  /** Re-measure and repaint: all layout reads first, then canvas writes. */
  function* redraw() {
    const on = enabled();
    root.hidden = !on;
    room.update(on);
    if (!on) {
      root.removeAttribute('aria-busy');
      for (const tile of tiles) tile.cancel?.();
      layout = undefined;
      cachedThumbnails.clear();
      lens.hide();
      publishStripMapping(view, undefined);
      bookmarks.layout();
      return;
    }
    if (!layout) root.setAttribute('aria-busy', 'true');
    const previousScale = scale?.y;
    const previousDpr = size.dpr;
    if (paletteDirty || !palette) {
      const nextPalette = yield* readPaletteSteps(probe);
      palette = nextPalette;
    }
    yield;
    let nextLayout = layout;
    let nextParagraphs: ParagraphMeasurements | undefined;
    const patch = !fullMeasurement && layout ? measured.update(dirtyParagraphs, view, layout) : undefined;
    if (!patch || !layout) {
      dirtyParagraphs.clear();
      nextParagraphs = new ParagraphMeasurements();
      nextLayout = yield* measureDocumentSteps(view, nextParagraphs);
    }
    if (!nextLayout) return;
    yield;
    const bookmarkMarkers = bookmarks.layout();
    const nextRect = root.getBoundingClientRect();
    const nextSize = { width: root.clientWidth, height: root.clientHeight, dpr: window.devicePixelRatio || 1 };
    yield;
    if (nextParagraphs) {
      // Ordinary keystrokes while scanning can reuse this geometry if their paragraph stayed put.
      if (dirtyParagraphs.size && !nextParagraphs.update(dirtyParagraphs, view, nextLayout)) {
        dirtyParagraphs.clear();
        schedule();
        return;
      }
      documentMarkers = nextLayout.markers;
      measured = nextParagraphs;
    }
    layout = nextLayout;
    fullMeasurement = false;
    dirtyParagraphs.clear();
    layout.markers = bookmarkMarkers.length ? [...documentMarkers, ...bookmarkMarkers].sort((a, b) => a.top - b.top) : documentMarkers;
    readSelection();
    stripRect = nextRect;
    size = nextSize;
    natural = miniScale(layout.bodyLineHeight, layout.bodyCharPx);
    scale = fitScale(stripColumn(natural, layout.columnWidth, size.width), layout.scrollHeight, size.height);
    if (projection?.scaleY !== scale.y || projection.pageHeight !== layout.scrollHeight || projection.dpr !== size.dpr) {
      projection = { scaleY: scale.y, pageHeight: layout.scrollHeight, dpr: size.dpr };
    }
    const themeChanged = paletteDirty || !palette;
    paletteDirty = false;
    const width = Math.max(1, Math.round(size.width * size.dpr));
    const height = Math.max(1, Math.round(size.height * size.dpr));
    const resized = stripMarks.width !== width || stripMarks.height !== height;
    if (resized) { stripMarks.width = width; stripMarks.height = height; }
    stripMarks.style.height = `${size.height}px`;
    if (themeChanged || resized || previousScale !== scale.y || previousDpr !== size.dpr || !sameStripMarkers(stripMarkers, layout.markers)) {
      paintStripMarkers(stripMarks, layout.markers, scale.y, palette, size.dpr);
      stripMarkers = layout.markers;
    }
    maxMarkerHeight = layout.markers.reduce((max, mark) => Math.max(max, mark.height), 0);
    positionNotch();
    const currentLayout = layout, currentScale = scale, currentPalette = palette;
    for (const tile of tiles) {
      if (patch && tile.index >= 0 && !tile.cancel && !resized && !themeChanged &&
        previousScale === scale.y && previousDpr === size.dpr && textDetail(scale, layout.bodyLineHeight) <= 0.5) {
        const dpr = size.dpr;
        const paint = (buffer: HTMLCanvasElement, top: number, height: number) =>
          paintRegionSteps(buffer, top, height, currentLayout, currentScale, currentPalette, dpr, thumbnails, cachedThumbnails.lookup);
        tile.cancel = scheduleWork((function* () {
          yield* patchTile(tile.canvas, patch, currentScale.y, dpr, tile.index * size.height, paint);
          tile.cancel = undefined;
        })(), 'minimap');
      } else {
        tile.cancel?.();
        tile.index = -1;
      }
    }
    cancelAnimationFrame(frame);
    place();
    cachedThumbnails.update(layout.diagrams);
    lens.refresh();
  }
  const enqueue = () => {
    cancelMeasure?.();
    clearTimeout(timer);
    timer = undefined;
    const start = () => {
      timer = undefined;
      cancelMeasure = scheduleWork(redraw(), 'minimap');
    };
    if (layout) timer = setTimeout(start, fullMeasurement && layout.leaves.length > LARGE_LAYOUT ? SLOW : QUICK);
    else start();
  };
  const schedule = () => { fullMeasurement = true; enqueue(); };
  const bookmarks = mountBookmarks(editor, schedule);
  const changesUpdated = ({ transaction }: EditorEvents['transaction']) => {
    if (transaction.docChanged && transaction.getMeta('preventUpdate') && !layout?.leaves.length) {
      root.setAttribute('aria-busy', 'true');
      for (const tile of tiles) tile.cancel?.();
      layout = undefined;
      schedule();
    } else if (transaction.getMeta(changesKey)) schedule();
  };
  editor.on('transaction', changesUpdated);
  editor.on('selectionUpdate', scheduleSelection);

  // Pointer: track click centres the viewport there and continues as a drag, like VS Code; capture keeps the drag outside.
  root.addEventListener('mousedown', e => e.preventDefault()); // keep the editor's caret and focus
  root.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !layout || !scale) return;
    lens.hide();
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
    if (!drag && e.pointerType === 'mouse') {
      lens.showAt(e.clientY);
      return;
    }
    if (!drag || e.pointerId !== drag.pointerId) return;
    window.scrollTo({ top: scrollFromDrag(drag.startScroll, e.clientY - drag.startY, drag.layout), behavior: 'instant' });
  });
  const end = (e: PointerEvent) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag = undefined;
    root.classList.remove('md-minimap-active');
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointerleave', () => { if (!drag) lens.hide(); });
  root.addEventListener('pointercancel', end);
  root.addEventListener('lostpointercapture', end);
  // Wheel: no handler. A fixed element passes wheel scrolling to the page, as VS Code's minimap passes it to the editor.

  const scrolled = () => {
    schedulePlace();
    // Lazy node views may change layout while scrolling. Re-measure once the gesture settles.
    if (timer !== undefined) enqueue();
    if (selectionTimer !== undefined) scheduleSelection();
  };
  window.addEventListener('scroll', scrolled, { passive: true });
  window.addEventListener('md-settings', schedule);
  const resize = new ResizeObserver(schedule);
  resize.observe(view);
  resize.observe(root);
  const decorated = /(?:^|\s)(?:md-find-hit|md-link-broken)(?:\s|$)/;
  const mutations = new MutationObserver(records => {
    let editedText = false;
    for (const r of records) {
      const target = r.target instanceof Element ? r.target : r.target.parentElement;
      if (!target) continue;
      if (r.type === 'attributes' && !(
        target.matches('.md-preview-artwork svg, .md-preview-artwork svg *, pre > code span, blockquote, .md-props, .md-props *') ||
        target.matches(MARKER_SELECTOR) || (r.attributeName === 'class' && decorated.test(r.oldValue ?? '')) ||
        r.attributeName === 'data-collapsed' || (r.attributeName === 'alt' && target.matches('img')))) continue;
      if (target.tagName === 'P' && (r.type === 'characterData' || (r.type === 'childList' &&
        Array.from(r.removedNodes).every(node => node.nodeType === Node.TEXT_NODE) &&
        Array.from(r.addedNodes).every(node => node.nodeType === Node.TEXT_NODE)))) {
        dirtyParagraphs.add(target);
        editedText = true;
      } else {
        schedule();
        return;
      }
    }
    if (editedText && (layout || !cancelMeasure)) enqueue();
  });
  mutations.observe(view, { childList: true, subtree: true, characterData: true, attributes: true, attributeOldValue: true });
  const props = document.querySelector('.md-props');
  if (props) {
    resize.observe(props);
    mutations.observe(props, { childList: true, subtree: true, characterData: true, attributes: true });
    props.addEventListener('input', schedule);
    props.addEventListener('change', schedule, true);
  }
  const imageLoaded = (e: Event) => { if (e.target instanceof HTMLImageElement) schedule(); };
  view.addEventListener('load', imageLoaded, true);
  // Theme switches change body classes and VS Code's variables on <html>; settings change data-minimap.
  const theme = new MutationObserver(records => {
    if (records.some(r => r.attributeName !== 'data-md-minimap-room')) {
      paletteDirty = true;
      thumbnails.invalidateTheme();
      lens.invalidateTheme();
      cachedThumbnails.clear();
    }
    schedule();
  });
  theme.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-minimap', 'data-md-minimap-room', 'data-vscode-theme-kind', 'data-vscode-theme-id', 'data-mermaid-theme'] });
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  void document.fonts?.ready.then(() => {
    if (!root.isConnected) return;
    lens.fontsReady();
    schedule();
  });
  schedule();

  const dispose = () => {
    cancelMeasure?.();
    for (const tile of tiles) tile.cancel?.();
    bookmarks.dispose();
    editor.off('transaction', changesUpdated);
    editor.off('selectionUpdate', scheduleSelection);
    clearTimeout(timer);
    clearTimeout(selectionTimer);
    cancelAnimationFrame(frame);
    cachedThumbnails.clear();
    resize.disconnect();
    mutations.disconnect();
    props?.removeEventListener('input', schedule);
    props?.removeEventListener('change', schedule, true);
    view.removeEventListener('load', imageLoaded, true);
    theme.disconnect();
    window.removeEventListener('scroll', scrolled);
    window.removeEventListener('md-settings', schedule);
    pulseSurfaces.delete(view);
    publishStripMapping(view, undefined);
    room.dispose();
    root.remove();
    lens.dispose();
  };
  editor.on('destroy', dispose);
  return dispose;
}
