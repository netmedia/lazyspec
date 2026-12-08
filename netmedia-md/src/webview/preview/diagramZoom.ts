// View-only zoom shared by the inline diagram and the expanded Mermaid viewer.
import { el } from '../menus/popup';
import { installDiagramPan } from './diagramPan';

interface Point { x: number; y: number }
interface ZoomSurface {
  viewport: HTMLElement;
  artwork: () => SVGSVGElement | null;
  size: (scale: number | null) => void;
  pan: (dx: number, dy: number) => void;
}

const STEP = 1.25;
const MIN = 0.05;
const MAX = 4;
const limit = (value: number) => Math.max(MIN, Math.min(MAX, value));
const field = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || !!target.closest('input, textarea, select'));

export class DiagramZoom {
  private scale: number | null = null;
  private events = new AbortController();
  private groups = new Map<HTMLElement, HTMLOutputElement>();
  private frame = 0;
  private wheel = 0;
  private observer?: ResizeObserver;
  private pointer: Point = { x: 0, y: 0 };

  constructor(private surface: ZoomSurface) {
    const { signal } = this.events;
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.label());
      this.observer.observe(surface.viewport);
    }
    installDiagramPan(surface.viewport, signal);
    surface.viewport.addEventListener('keydown', e => this.key(e), { signal });
    surface.viewport.addEventListener('wheel', e => {
      if ((!e.ctrlKey && !e.metaKey) || e.altKey || e.shiftKey || !surface.artwork() || !e.cancelable) return;
      e.preventDefault();
      e.stopPropagation();
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? surface.viewport.clientHeight : 1;
      this.wheel += e.deltaY * unit;
      this.pointer = { x: e.clientX, y: e.clientY };
      this.frame ||= requestAnimationFrame(() => {
        this.frame = 0;
        const factor = Math.exp(-Math.max(-150, Math.min(150, this.wheel)) / 240);
        this.wheel = 0;
        this.change(factor, this.pointer);
      });
    }, { passive: false, signal });
  }

  controls() {
    const group = el('div', 'md-diagram-zoom-controls');
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'Diagram zoom');
    const control = (text: string, label: string, run: () => void) => {
      const button = el('button', 'md-diagram-button', text);
      button.type = 'button';
      button.title = label;
      button.setAttribute('aria-label', label);
      button.addEventListener('click', run);
      return button;
    };
    const level = el('output', 'md-diagram-percent');
    level.setAttribute('aria-label', 'Zoom level');
    group.append(
      control('−', 'Zoom out', () => this.change(1 / STEP)), level,
      control('+', 'Zoom in', () => this.change(STEP)),
      control('Fit', 'Fit diagram', () => this.fit()),
    );
    group.addEventListener('keydown', e => {
      if (this.key(e)) return;
      if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
    });
    this.groups.set(group, level);
    this.label();
    return group;
  }

  removeControls(group: HTMLElement) {
    this.groups.delete(group);
  }

  key(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || e.altKey || e.metaKey || e.ctrlKey || field(e.target) || !this.surface.artwork()) return false;
    if (e.key === '0') this.fit();
    else if (e.key === '+' || e.key === '=') this.change(STEP);
    else if (e.key === '-' || e.key === '−') this.change(1 / STEP);
    else return false;
    e.preventDefault();
    e.stopPropagation();
    return true;
  }

  refresh() {
    this.surface.size(this.scale);
    this.label();
  }

  private label() {
    const svg = this.surface.artwork();
    const intrinsic = svg?.viewBox.baseVal.width ?? 0;
    const scale = this.scale ?? (svg && intrinsic > 0 ? svg.getBoundingClientRect().width / intrinsic : 0);
    const text = scale > 0 ? `${Math.round(scale * 100)}%` : 'Auto';
    for (const level of this.groups.values()) {
      if (level.textContent !== text) level.textContent = text;
    }
  }

  private fit() {
    this.scale = null;
    this.refresh();
  }

  fitBounds(bounds: DOMRect) {
    const svg = this.surface.artwork();
    const viewport = this.surface.viewport.getBoundingClientRect();
    const before = svg?.getBoundingClientRect();
    if (!svg || !before?.width || !before.height || !bounds.width || !bounds.height || !viewport.width || !viewport.height) return;
    const current = before.width / svg.viewBox.baseVal.width;
    if (!Number.isFinite(current)) return;
    const height = Math.min(viewport.height, window.innerHeight * 0.7, 760);
    const x = (bounds.left + bounds.width / 2 - before.left) / before.width;
    const y = (bounds.top + bounds.height / 2 - before.top) / before.height;
    const ratio = Math.min((viewport.width - 56) / bounds.width, (height - 56) / bounds.height);
    this.scale = limit(current * ratio);
    this.refresh();
    const after = svg.getBoundingClientRect();
    const pane = this.surface.viewport.getBoundingClientRect();
    const top = Math.max(0, pane.top);
    const bottom = Math.min(pane.bottom, window.innerHeight);
    this.surface.pan(after.left + x * after.width - pane.left - pane.width / 2, after.top + y * after.height - (top + bottom) / 2);
  }

  private change(factor: number, point?: Point) {
    const svg = this.surface.artwork();
    if (!svg) return;
    const before = svg.getBoundingClientRect();
    const width = svg.viewBox.baseVal.width;
    if (!(width > 0 && before.width > 0 && before.height > 0)) return;
    const current = before.width / width;
    const next = limit(current * factor);
    if ((factor > 1 && next <= current) || (factor < 1 && next >= current)) return;
    const viewport = this.surface.viewport.getBoundingClientRect();
    const anchor = point ?? { x: viewport.left + viewport.width / 2,
      y: (Math.max(0, viewport.top) + Math.min(window.innerHeight, viewport.bottom)) / 2 };
    const x = (anchor.x - before.left) / before.width;
    const y = (anchor.y - before.top) / before.height;
    this.scale = next;
    this.refresh();
    const after = svg.getBoundingClientRect();
    this.surface.pan(after.left + x * after.width - anchor.x, after.top + y * after.height - anchor.y);
  }

  destroy() {
    this.events.abort();
    this.observer?.disconnect();
    cancelAnimationFrame(this.frame);
    this.groups.clear();
  }
}
