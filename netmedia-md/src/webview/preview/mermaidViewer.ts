// Read-only Mermaid viewer (the block's Zoom button): fit, zoom and pan on an independently scrollable canvas, Find a step
// (highlights matches, Enter steps through them), a palette preview (Auto / Light / Dark / Print, re-rendered by the
// caller so saved positions still apply) and a minimap. The drawing lives in a shadow root, so the renderer's ids and
// styles stay isolated from the inline preview. Animated links stay still under `md-diagram-still` or reduced motion.
import type { Palette } from '../diagram/shapes/families';
import { DiagramZoom } from './diagramZoom';
import { Minimap } from './minimap';
import { copyDiagramButton } from './copyDiagramImage';
import { el } from '../menus/popup';
import { responsiveDiagramActions } from './responsiveActions';

export type ViewerPalette = 'auto' | Palette;
export interface ViewerOptions {
  /** The same diagram drawn in another palette, or null when it does not render. */
  rerender?: (palette: Palette) => Promise<SVGSVGElement | null>;
}

export function renderedDiagram(block: Node | null): SVGSVGElement | null {
  if (!(block instanceof HTMLElement) || !block.classList.contains('md-mermaid-block')) return null;
  const svg = block.querySelector<SVGSVGElement>(':scope > .md-preview-surface > .md-mermaid-render > .md-preview-stage > .md-preview-artwork > svg');
  const box = svg?.viewBox.baseVal;
  return box && box.width > 0 && box.height > 0 ? svg : null;
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();

/** Indices of the labels that contain the query (case- and accent-insensitive: "cek" finds "Ček"). */
export function findMatches(labels: readonly string[], query: string): number[] {
  const q = fold(query);
  if (!q) return [];
  return labels.flatMap((l, i) => (fold(l).includes(q) ? [i] : []));
}

// A glow, not a stroke: Mermaid's classDef rules are `!important` inside the drawing and would win over a stroke colour.
const VIEWER_CSS = `:host{display:block}
.md-find-hit { filter: drop-shadow(0 0 2px var(--warning)); }
.md-find-current { filter: drop-shadow(0 0 5px var(--warning)) drop-shadow(0 0 2px var(--warning)); }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; } }`;

export function openMermaidViewer(source: SVGSVGElement, restoreFocus: () => void, options: ViewerOptions = {}) {
  const dialog = el('dialog', 'md-diagram-viewer');
  dialog.setAttribute('aria-label', 'Mermaid diagram');
  const controls = el('div', 'md-diagram-controls');
  const viewport = el('div', 'md-diagram-viewport');
  viewport.tabIndex = 0;
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', 'Scrollable diagram');

  const stage = el('div', 'md-diagram-stage');
  const artwork = el('div', 'md-diagram-artwork');
  const root = artwork.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = VIEWER_CSS + (document.body.classList.contains('md-diagram-still') ? '\n* { animation: none !important; }' : '');
  const inlineHost = source.closest('.md-preview-artwork');
  const cloneInline = () => (inlineHost?.querySelector(':scope > svg') ?? source).cloneNode(true) as SVGSVGElement;
  let svg = cloneInline();
  root.append(style, svg);
  stage.append(artwork);
  viewport.append(stage);

  const button = (text: string, label = text) => {
    const control = el('button', 'md-diagram-button', text);
    control.type = 'button';
    control.setAttribute('aria-label', label);
    return control;
  };
  const close = button('Close', 'Close diagram');
  const padding = 16;
  stage.style.padding = `${padding}px`;
  const events = new AbortController();
  const minimap = new Minimap(viewport, () => svg, events.signal);
  const paintCanvas = (drawing: SVGSVGElement) => {
    const color = drawing.dataset.mdBackground ?? '';
    stage.style.backgroundColor = color;
    minimap.dom.style.backgroundColor = color;
  };
  paintCanvas(svg);
  const zoom = new DiagramZoom({
    viewport,
    artwork: () => svg,
    size(scale) {
      const { width, height } = svg.viewBox.baseVal;
      const sized = scale ?? Math.max(1 / Math.max(width, height), Math.min(
        1, (viewport.offsetWidth - 2 * padding) / width, (viewport.offsetHeight - 2 * padding) / height,
      ));
      Object.assign(svg.style, {
        display: 'block', width: `${width * sized}px`, height: `${height * sized}px`, maxWidth: 'none', maxHeight: 'none',
      });
      requestAnimationFrame(() => minimap.update());
    },
    pan(dx, dy) { viewport.scrollBy(dx, dy); },
  });

  // ── find ──
  const find = el('input', 'md-diagram-find') as HTMLInputElement;
  find.type = 'search';
  find.placeholder = 'Find a step';
  find.setAttribute('aria-label', 'Find a step');
  const count = el('output', 'md-diagram-find-count');
  count.setAttribute('aria-live', 'polite');
  let hits: Element[] = [];
  let current = -1;
  const nodes = () => [...svg.querySelectorAll('g.node')];
  const show = (i: number) => {
    hits.forEach((n, k) => n.classList.toggle('md-find-current', k === i));
    current = i;
    count.textContent = hits.length ? `${i + 1} of ${hits.length}` : find.value.trim() ? 'No match' : '';
    const target = hits[i]?.getBoundingClientRect();
    if (!target) return;
    const v = viewport.getBoundingClientRect();
    viewport.scrollBy({ left: target.left + target.width / 2 - (v.left + v.width / 2), top: target.top + target.height / 2 - (v.top + v.height / 2), behavior: 'instant' });
  };
  const search = () => {
    const all = nodes();
    all.forEach((n) => n.classList.remove('md-find-hit', 'md-find-current'));
    hits = findMatches(all.map((n) => n.textContent ?? ''), find.value).map((i) => all[i]);
    hits.forEach((n) => n.classList.add('md-find-hit'));
    show(hits.length ? 0 : -1);
  };
  find.addEventListener('input', search, { signal: events.signal });
  find.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); find.select(); }
    else if (e.key === 'Enter' && hits.length) { e.preventDefault(); show((current + (e.shiftKey ? hits.length - 1 : 1)) % hits.length); }
    else if (e.key === 'Escape' && find.value) { e.preventDefault(); find.value = ''; search(); }
  }, { signal: events.signal });

  // ── palette preview ──
  const palettes = el('div', 'md-diagram-palettes');
  palettes.setAttribute('role', 'group');
  palettes.setAttribute('aria-label', 'Preview colours');
  const choices: ViewerPalette[] = options.rerender ? ['auto', 'light', 'dark', 'print'] : [];
  const names: Record<ViewerPalette, string> = { auto: 'Auto', light: 'Light', dark: 'Dark', print: 'Print' };
  let request = 0;
  let active: ViewerPalette = 'auto';
  const display = (next: SVGSVGElement) => {
    paintCanvas(next);
    svg.replaceWith(next);
    svg = next;
    zoom.refresh();
    if (find.value) search();
  };
  const pick = async (p: ViewerPalette) => {
    const mine = ++request;
    const next = p === 'auto' ? cloneInline() : await options.rerender?.(p);
    if (mine !== request || !next || !dialog.open) return;
    active = p;
    for (const b of palettes.children) b.setAttribute('aria-pressed', String(b.getAttribute('data-palette') === p));
    display(next);
  };
  for (const p of choices) {
    const b = button(names[p], `Preview in ${names[p]} colours`);
    b.dataset.palette = p;
    b.setAttribute('aria-pressed', String(p === 'auto'));
    b.addEventListener('click', () => void pick(p), { signal: events.signal });
    palettes.append(b);
  }

  const zoomTools = zoom.controls();
  const copy = copyDiagramButton(() => svg, () => stage.style.backgroundColor);
  const secondary = [zoomTools, find, count, ...(choices.length ? [palettes] : []), copy];
  controls.append(...secondary, close);
  const tools = responsiveDiagramActions(controls, dialog, secondary, () => true, 800, 55, events.signal);
  const frame = el('div', 'md-diagram-frame');
  frame.append(viewport, minimap.dom);
  dialog.append(controls, frame);

  const observer = new ResizeObserver(() => zoom.refresh());
  // The inline renderer replaces its SVG after a theme change. Auto follows its finished layout.
  const inlineObserver = new MutationObserver(() => {
    if (active === 'auto' && dialog.open) display(cloneInline());
  });
  if (inlineHost) inlineObserver.observe(inlineHost, { childList: true });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('keydown', (e) => {
    if (e.target !== find && zoom.key(e)) return;
    e.stopPropagation(); // keep viewer keys out of the VS Code workbench
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') { e.preventDefault(); if (!tools.focus(find)) find.focus(); find.select(); return; }
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      dialog.close();
    }
  });
  dialog.addEventListener('close', () => {
    observer.disconnect();
    inlineObserver.disconnect();
    events.abort();
    zoom.destroy();
    dialog.remove();
    restoreFocus();
  });
  document.body.append(dialog);
  dialog.showModal();
  tools.refresh();
  zoom.refresh();
  observer.observe(viewport);
  viewport.focus({ preventScroll: true });
}
