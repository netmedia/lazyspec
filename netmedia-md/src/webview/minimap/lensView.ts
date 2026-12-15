// Mount the hover lens and update its cached crop, landmark overlay and viewport frame.
import { el } from '../menus/popup';
import type { MiniScale } from './geometry';
import { fitLens, headingPathAt, lensAnnotationLabel, lensChangeCount, lensPosition, lensPositionLabel, lensRegion, lensViewport } from './lens';
import { headingColourReader, resolveHeadingColours } from './lensHeadingColours';
import type { LensHeadingStyle } from './lensHeadings';
import { cacheTextMetrics, fitHeadingPath } from './lensText';
import { paintLensMarkers } from './markerPaint';
import type { DocLayout } from './measure';
import type { SelectionMarkers } from './measureMarkers';
import { paintRegion, type Palette } from './paint';
import { createThumbnails, type CachedThumbnailLookup } from './thumbnail';

interface LensContext {
  layout: DocLayout;
  scale: MiniScale;
  natural: MiniScale;
  palette: Palette;
  dpr: number;
  stripRect: DOMRect;
  contentTop: number;
  selection: SelectionMarkers;
  maxMarkerHeight: number;
}

export function mountLens(root: HTMLElement, editor: HTMLElement, read: () => LensContext | undefined, cached: CachedThumbnailLookup) {
  const band = el('div', 'md-minimap-band');
  band.hidden = true;
  root.append(band);
  const lens = el('div', 'md-minimap-lens');
  lens.hidden = true;
  lens.setAttribute('aria-hidden', 'true');
  const header = el('div', 'md-minimap-lens-header');
  const path = el('span', 'md-minimap-lens-path');
  const status = el('span', 'md-minimap-lens-status');
  status.style.textOverflow = 'ellipsis';
  header.append(path, status);
  const surface = el('div', 'md-minimap-lens-surface');
  const canvas = el('canvas', 'md-minimap-lens-canvas');
  const overlay = el('canvas', 'md-minimap-lens-overlay');
  const viewport = el('div', 'md-minimap-lens-viewport');
  surface.append(canvas, viewport, overlay);
  lens.append(header, surface);
  document.body.append(lens);
  // Sibling of ProseMirror so the probes use the document's heading styles without entering its content.
  const probe = el('div', 'md-minimap-probe md-minimap-heading-probe');
  const h1 = document.createElement('h1'), h2 = document.createElement('h2'), h3 = document.createElement('h3');
  probe.setAttribute('aria-hidden', 'true');
  probe.append(h1, h2, h3);
  editor.after(probe);

  const pathBar = document.querySelector('.md-pathbar');
  const fileName = () => pathBar?.querySelector('.md-pathbar-name')?.textContent?.trim();
  let file = fileName();
  const textCtx = document.createElement('canvas').getContext('2d');
  let measure = cacheTextMetrics(textCtx);
  const readColour = headingColourReader();
  let heading: LensHeadingStyle | undefined;
  let colourKey = '';
  let font = { family: 'sans-serif', header: '11px sans-serif', gap: 8 };
  let hoverY: number | undefined;
  let frame = 0;
  let dirty = true;
  let viewportHeight = 0;
  let crop: { top: number; from: number; to: number; centre: number; count: number; annotations: string; width: number;
    zoom: MiniScale; parts: string[]; scrollHeight: number } | undefined;

  const updateOverlay = () => {
    const data = read();
    if (hoverY === undefined || !crop || !data) return;
    paintLensMarkers(overlay, data.layout.markers, data.maxMarkerHeight, data.selection,
      crop.top, crop.zoom, data.layout.columnWidth, data.palette, data.dpr);
  };
  const scroll = (scrollTop: number, height: number) => {
    if (hoverY === undefined || !crop) return;
    const { top, from, to, centre, count, annotations, width, zoom, parts, scrollHeight } = crop;
    const position = lensPositionLabel(centre, scrollHeight, count, { top: scrollTop, height });
    const label = annotations ? `${annotations} · ${position}` : position;
    if (status.textContent !== label) {
      status.textContent = label;
      status.title = label;
      const widthOf = (value: string) => measure(font.header, value).width;
      path.textContent = fitHeadingPath(parts, width - Math.ceil(widthOf(label)) - font.gap, widthOf);
    }
    const bottom = Math.min(scrollHeight, scrollTop + height);
    const hidden = scrollTop >= to || bottom <= from;
    if (viewport.hidden !== hidden) viewport.hidden = hidden;
    if (!hidden) {
      viewport.style.transform = `translateY(${scrollTop * zoom.y - top}px)`;
      const pixels = (bottom - scrollTop) * zoom.y;
      if (viewportHeight !== pixels) {
        viewportHeight = pixels;
        viewport.style.height = `${pixels}px`;
      }
    }
  };
  const measureStyles = (editorForeground: string) => {
    const css = getComputedStyle(header);
    font = { family: css.fontFamily, header: `${css.fontSize} ${css.fontFamily}`, gap: parseFloat(css.columnGap) };
    const primary = getComputedStyle(h1);
    const paper = getComputedStyle(lens).backgroundColor;
    const key = [paper, primary.color, css.color, editorForeground].join('\n');
    let colours = heading?.colours;
    if (!colours || key !== colourKey) {
      const editorInk = readColour(editorForeground, [0, 0, 0, 1]);
      const documentInk = readColour(primary.color, editorInk);
      colours = resolveHeadingColours(readColour(paper, [255, 255, 255, 1]), documentInk,
        readColour(css.color, documentInk), editorInk);
      colourKey = key;
    }
    heading = { family: primary.fontFamily || font.family, colours,
      sizes: [parseFloat(primary.fontSize), parseFloat(getComputedStyle(h2).fontSize), parseFloat(getComputedStyle(h3).fontSize)] };
  };
  const paint = () => {
    frame = 0;
    const data = read();
    if (hoverY === undefined || !data) return;
    if (dirty || !heading) measureStyles(data.palette.text);
    if (!heading) return;
    const { layout, scale, natural, palette, dpr, stripRect, contentTop } = data;
    const { innerWidth, innerHeight, scrollY } = window;
    const { width, height } = lensViewport(innerWidth, innerHeight);
    const zoom = fitLens(natural, layout.columnWidth, width);
    const region = lensRegion(hoverY - stripRect.top, contentTop, scale.y, zoom.y, layout.scrollHeight, height);
    if (!dirty && crop?.top === region.top) return;
    dirty = false;
    const w = Math.round(width * dpr), h = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    for (const layer of [canvas, overlay]) {
      if (layer.width !== w || layer.height !== h) { layer.width = w; layer.height = h; }
    }
    const from = region.top / zoom.y;
    const to = Math.min(layout.scrollHeight, (region.top + height) / zoom.y);
    const centre = (from + to) / 2;
    const count = lensChangeCount(layout.changes, layout.maxChangeHeight, from, to);
    const annotations = lensAnnotationLabel(layout.markers, data.maxMarkerHeight, from, to);
    const parts = headingPathAt(layout.headings, centre) ?? [layout.title || file || ''];
    crop = { top: region.top, from, to, centre, count, annotations, width, zoom, parts, scrollHeight: layout.scrollHeight };
    status.textContent = '';
    scroll(scrollY, innerHeight);
    thumbnails.beginFrame();
    paintRegion(canvas, region.top, height, layout, zoom, palette, dpr, thumbnails, cached, { family: font.family, measure, heading });
    updateOverlay();
    const position = lensPosition(stripRect.top + region.bandTop, stripRect.left, width, height, innerWidth, innerHeight);
    lens.style.transform = `translateY(${position.top}px)`;
    lens.style.right = `${position.right}px`;
    band.style.transform = `translateY(${region.bandTop}px)`;
    band.style.height = `${region.bandHeight}px`;
    lens.hidden = false;
    band.hidden = false;
  };
  const schedule = () => { if (!frame && hoverY !== undefined && root.isConnected) frame = requestAnimationFrame(paint); };
  const refresh = () => { dirty = true; schedule(); };
  const thumbnails = createThumbnails(refresh);
  const pathChanged = new MutationObserver(() => { file = fileName(); refresh(); });
  if (pathBar) pathChanged.observe(pathBar, { childList: true, subtree: true, characterData: true });

  return {
    showAt(y: number) {
      if (hoverY === y) return;
      hoverY = y;
      schedule();
    },
    hide() { hoverY = undefined; crop = undefined; lens.hidden = true; band.hidden = true; },

    fontsReady() { measure = cacheTextMetrics(textCtx); },
    invalidateTheme: thumbnails.invalidateTheme,
    refresh,
    // The full content normally fits the strip. A moving strip offset still shifts the crop under the pointer.
    schedule,
    scroll,
    updateOverlay,
    dispose() {
      cancelAnimationFrame(frame);
      pathChanged.disconnect();
      probe.remove();
      lens.remove();
    },
  };
}
