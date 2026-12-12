// In the browser, keep the canvas at full column width and fit controls into available side space.
import { svg } from '../../menus/popup';

const MIN_HEIGHT = 220;
const STEP = 24;
const SIDE_GAP = 12;
const MIN_INSPECTOR_WIDTH = 236;
const maxHeight = () => Math.max(MIN_HEIGHT, window.innerHeight - 128);

export function dockDiagramCanvas(surface: HTMLElement, editor: HTMLElement, viewport: HTMLElement, minimap: HTMLElement,
  refresh: () => void): () => void {
  const events = new AbortController();
  const options = { signal: events.signal };
  const frame = document.createElement('div');
  frame.className = 'md-dg-canvas-frame';
  frame.style.setProperty('--dg-canvas-min', `${MIN_HEIGHT}px`);
  const grip = document.createElement('div');
  grip.className = 'md-dg-canvas-grip';
  grip.tabIndex = 0;
  grip.title = 'Resize diagram canvas';
  grip.setAttribute('role', 'slider');
  grip.setAttribute('aria-label', grip.title);
  grip.setAttribute('aria-orientation', 'vertical');
  grip.setAttribute('aria-valuemin', String(MIN_HEIGHT));
  grip.append(svg('M9 5H5v4m0-4 5 5m5 9h4v-4m0 4-5-5'));
  const anchor = document.createComment('diagram canvas');
  viewport.before(anchor);
  surface.dataset.dockedDiagram = '';
  const bar = editor.querySelector(':scope > .md-dg-bar');
  const tools = document.createElement('div');
  tools.className = 'md-dg-canvas-tools';
  const shapes = bar?.querySelector(':scope > .md-dg-group-shapes');
  const lines = bar?.querySelector(':scope > .md-dg-group-lines');
  if (shapes && lines) tools.append(shapes, lines);
  bar?.after(tools, frame);
  frame.append(viewport, minimap, grip);

  let requested: number | null = null;
  let drag: { pointer: number; y: number; height: number } | null = null;
  const sync = () => {
    const bounds = frame.getBoundingClientRect();
    const available = document.documentElement.clientWidth - bounds.right - 2 * SIDE_GAP;
    editor.toggleAttribute('data-diagram-shapes-side', bounds.left >= 56 + 2 * SIDE_GAP);
    editor.style.setProperty('--dg-canvas-top', `${frame.offsetTop}px`);
    editor.toggleAttribute('data-diagram-inspector-side', available >= MIN_INSPECTOR_WIDTH);
    editor.style.setProperty('--dg-inspector-space', `${Math.max(0, Math.floor(available))}px`);
    editor.style.setProperty('--dg-inspector-top', `${frame.offsetTop}px`);
    const max = maxHeight();
    frame.style.setProperty('--dg-canvas-max', `${max}px`);
    const value = Math.min(max, Math.max(MIN_HEIGHT, requested ?? viewport.offsetHeight));
    if (requested !== null) viewport.style.blockSize = `${value}px`;
    grip.setAttribute('aria-valuemax', String(max));
    grip.setAttribute('aria-valuenow', String(value));
    grip.setAttribute('aria-valuetext', `${value} pixels tall`);
    refresh();
  };
  const setHeight = (height: number) => {
    requested = Math.min(maxHeight(), Math.max(MIN_HEIGHT, Math.round(height)));
    sync();
  };

  grip.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || drag) return;
    event.preventDefault();
    grip.focus({ preventScroll: true });
    grip.setPointerCapture(event.pointerId);
    drag = { pointer: event.pointerId, y: event.clientY, height: viewport.offsetHeight };
  }, options);
  grip.addEventListener('pointermove', (event) => {
    if (drag?.pointer === event.pointerId) setHeight(drag.height + event.clientY - drag.y);
  }, options);
  grip.addEventListener('lostpointercapture', (event) => {
    if (drag?.pointer === event.pointerId) drag = null;
  }, options);
  grip.addEventListener('keydown', (event) => {
    const height = viewport.offsetHeight;
    const target = ({ ArrowUp: height - STEP, ArrowDown: height + STEP, Home: MIN_HEIGHT, End: maxHeight() } as Record<string, number>)[event.key];
    if (typeof target !== 'number' || event.metaKey || event.ctrlKey || event.altKey || event.isComposing) return;
    event.preventDefault();
    event.stopPropagation();
    setHeight(target);
  }, options);

  const observer = new ResizeObserver(sync);
  observer.observe(viewport);
  observer.observe(editor);
  window.addEventListener('resize', sync, options);
  sync();

  return () => {
    events.abort();
    observer.disconnect();
    viewport.style.removeProperty('block-size');
    anchor.replaceWith(viewport, minimap);
    if (shapes && lines) bar?.prepend(shapes, lines);
    tools.remove();
    frame.remove();
    editor.removeAttribute('data-diagram-shapes-side');
    delete surface.dataset.dockedDiagram;
  };
}
