// Position gutter buttons and project bookmark ticks onto the existing change ruler.
import type { EditorView } from '@tiptap/pm/view';
import type { BookmarkAnchor } from '../../protocol';
import type { BlockIndex } from './anchors';
import type { Marker } from '../minimap/measureMarkers';
import { getStripMapping, STRIP_PROJECTION_CHANGED, stripBandGeometry, type StripProjection } from '../minimap/stripMapping';
import { rememberReadingJump } from '../reading/anchors';
import { toast } from '../toast';

function stopButtonKey(event: KeyboardEvent) {
  if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
}

export function bookmarkView(view: EditorView, remove: (id: string) => void) {
  const root = document.createElement('div');
  root.className = 'md-bookmark-gutter';
  document.body.append(root);
  const buttons = new Map<string, HTMLButtonElement>();
  const layer = document.createElement('div');
  layer.className = 'md-bookmark-ruler-ticks';
  layer.setAttribute('aria-hidden', 'true');
  let markers: Marker[] = [];
  let projection: StripProjection | undefined;
  let flash: HTMLElement | undefined;
  let flashTimer: ReturnType<typeof setTimeout> | undefined;
  let undo: HTMLButtonElement | undefined;

  const renderRuler = () => {
    const track = markers.length ? document.querySelector<HTMLElement>('.md-change-ruler .md-change-marker-track') : null;
    if (!track) { layer.remove(); return; }
    projection = getStripMapping(view.dom)?.projection;
    const height = track.clientHeight;
    const pageHeight = Math.max(1, document.documentElement.scrollHeight);
    const fitted = projection ?? { pageHeight, scaleY: height / pageHeight, dpr: window.devicePixelRatio || 1 };
    const ticks = markers.map(mark => {
      const tick = document.createElement('span');
      const band = stripBandGeometry(mark.top, mark.height, fitted);
      tick.style.top = `${band.top}px`;
      tick.style.height = `${band.height}px`;
      return tick;
    });
    layer.replaceChildren(...ticks);
    if (layer.parentElement !== track) track.append(layer);
  };
  const mappingChanged = () => {
    if (markers.length && getStripMapping(view.dom)?.projection !== projection) renderRuler();
  };
  const rulerChanged = new MutationObserver(records => {
    if (markers.length && records.some(record => Array.from(record.addedNodes)
      .some(node => node instanceof Element && node.classList.contains('md-change-ruler')))) renderRuler();
  });
  rulerChanged.observe(document.body, { childList: true });
  view.dom.addEventListener(STRIP_PROJECTION_CHANGED, mappingChanged);

  return {
    layout(anchors: BookmarkAnchor[], index: BlockIndex | undefined): Marker[] {
      if (!anchors.length && !buttons.size) return markers;
      const column = anchors.length ? view.dom.getBoundingClientRect().left : 0;
      const { scrollX, scrollY } = window;
      const seen = new Set<string>();
      const boxes = [];
      for (const anchor of anchors) {
        const block = index?.blocks[anchor.index];
        const node = block && view.nodeDOM(block.pos);
        if (!(node instanceof Element)) continue;
        const rect = node.getBoundingClientRect();
        if (!rect.height) continue;
        const height = Math.min(20, rect.height);
        boxes.push({ anchor, top: rect.top + scrollY, left: rect.left + scrollX, height });
      }
      markers = [];
      for (const { anchor, top, left, height } of boxes) {
        seen.add(anchor.id);
        let button = buttons.get(anchor.id);
        if (!button) {
          button = document.createElement('button');
          button.type = 'button';
          button.className = 'md-bookmark-glyph';
          button.setAttribute('aria-label', 'Remove bookmark');
          button.addEventListener('keydown', stopButtonKey);
          button.addEventListener('mousedown', event => event.preventDefault());
          button.addEventListener('click', () => remove(anchor.id));
          buttons.set(anchor.id, button);
          root.append(button);
        }
        button.title = anchor.preview ? `Remove bookmark · ${anchor.preview}` : 'Remove bookmark';
        const space = document.body.hasAttribute('data-md-inline-insert') ? 73 : 52;
        button.style.left = `${Math.max(scrollX + 1, left - space)}px`;
        button.style.top = `${top + height / 2}px`;
        markers.push({ kind: 'bookmark', top, left: left - column - scrollX, width: 0, height });
      }
      for (const [id, button] of buttons) {
        if (seen.has(id)) continue;
        if (document.activeElement === button) view.dom.focus({ preventScroll: true });
        button.remove();
        buttons.delete(id);
      }
      renderRuler();
      return markers.sort((a, b) => a.top - b.top);
    },
    removed(restore: () => void) {
      toast('Bookmark removed', 5000);
      undo = document.createElement('button');
      undo.className = 'md-external-show';
      undo.type = 'button';
      undo.textContent = 'Undo';
      undo.addEventListener('keydown', stopButtonKey);
      undo.addEventListener('click', () => {
        if (document.activeElement === undo) view.dom.focus({ preventScroll: true });
        undo?.remove();
        restore();
      }, { once: true });
      document.querySelector('.md-toast.on')?.append(undo);
    },
    reveal(anchor: BookmarkAnchor, index: BlockIndex) {
      const block = index.blocks[anchor.index];
      const node = block && view.nodeDOM(block.pos);
      if (!(node instanceof Element)) return;
      const rect = node.getBoundingClientRect();
      let top = rect.top;
      if (anchor.offset) {
        try {
          const point = view.coordsAtPos(block.pos + anchor.offset);
          if (point.top >= rect.top && point.top < rect.bottom) top = point.top;
        } catch { /* A collapsed or rendered node can have no text coordinates. */ }
      }
      rememberReadingJump(view);
      const flashTop = window.scrollY + rect.top;
      const flashLeft = window.scrollX + rect.left;
      window.scrollBy({ top: top - window.innerHeight * .3, behavior: 'instant' });

      clearTimeout(flashTimer);
      flash?.remove();
      flash = document.createElement('div');
      flash.className = 'md-external-layer md-external-fade';
      flash.setAttribute('aria-hidden', 'true');
      const band = document.createElement('div');
      band.className = 'md-external-block';
      Object.assign(band.style, { top: `${flashTop}px`, left: `${flashLeft}px`, width: `${rect.width}px`, height: `${rect.height}px` });
      flash.append(band);
      document.body.append(flash);
      flashTimer = setTimeout(() => flash?.remove(), window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 2000 : 1500);
    },
    dispose() {
      rulerChanged.disconnect();
      view.dom.removeEventListener(STRIP_PROJECTION_CHANGED, mappingChanged);
      root.remove();
      layer.remove();
      undo?.remove();
      clearTimeout(flashTimer);
      flash?.remove();
    },
  };
}
