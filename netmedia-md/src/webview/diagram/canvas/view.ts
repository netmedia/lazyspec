// Binds visual editing and overlays to the Mermaid SVG already displayed in the preview viewport.
import type { Point } from '../model/layout';
import type { Graph } from '../model/types';
import { DiagramGeometry } from './geometry';
import { enclose } from './arrangement';
import { bindEdges } from './edges';
import type { DropTarget } from './drop';

/** Node id of a rendered `g.node`: Mermaid's `data-id`, else parsed from its element id (`…flowchart-<id>-<n>`). */
export function nodeIdOf(g: Element): string | null {
  const data = g.getAttribute('data-id');
  if (data) return data;
  const m = /flowchart-(.+)-\d+$/.exec(g.id);
  return m ? m[1] : null;
}

/** Every rendered node element by its flowchart id (first one wins). */
export function nodeElements(root: ParentNode): Map<string, SVGGElement> {
  const out = new Map<string, SVGGElement>();
  for (const g of root.querySelectorAll<SVGGElement>('g.node')) {
    const id = nodeIdOf(g);
    if (id && !out.has(id)) out.set(id, g);
  }
  return out;
}

/** The flowchart node id under an event target, or null (edges, labels of lanes, empty canvas). */
export function nodeAt(target: EventTarget | null, known: (id: string) => boolean): string | null {
  const g = target instanceof Element ? target.closest('g.node') : null;
  const id = g ? nodeIdOf(g) : null;
  return id && known(id) ? id : null;
}

export interface Size { width: number; height: number }

/** Natural size of a rendered SVG from its viewBox (Mermaid sets `width="100%"`, which sizes circularly in a max-content stage). */
export function svgSize(svg: SVGSVGElement): Size | null {
  const vb = (svg.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  if (vb.length !== 4 || !(vb[2] > 0) || !(vb[3] > 0)) return null;
  return { width: vb[2], height: vb[3] };
}

export class CanvasView {
  readonly dom: HTMLDivElement;
  readonly events = new AbortController();
  /** Positioned wrapper holding the SVG and overlays (handles, inline rename). */
  readonly stage: HTMLDivElement;
  /** Overlay for the quick-add handles, in stage coordinates. */
  readonly handles: HTMLDivElement;
  /** Overlay boxes for the selected / connect-source / drop-target step (Mermaid's inline `!important` node styles win
   *  over any stylesheet rule on the shapes, so the marks are drawn beside them, not on them). */
  private marks: HTMLDivElement;
  private marked: { selected: ReadonlySet<string>; from: string | null } = { selected: new Set(), from: null };
  private marqueeBox = document.createElement('div');
  private art: HTMLDivElement;
  private empty: HTMLElement | null = null;
  private nodes = new Map<string, SVGGElement>();
  private edges = new Map<string, SVGPathElement>();
  private svg: SVGSVGElement | null = null;
  private drop: Element | null = null;
  geometry: DiagramGeometry | null = null;

  constructor(viewport: HTMLDivElement) {
    this.dom = viewport;
    this.dom.classList.add('md-dg-canvas');
    this.dom.tabIndex = 0;
    this.dom.setAttribute('role', 'application');
    this.dom.setAttribute('aria-roledescription', 'diagram canvas');
    this.dom.setAttribute('aria-label', 'Diagram canvas. Hold Space and drag to pan. Arrow keys move between steps, Enter renames, A adds a process, Shift+Enter adds a decision.');
    this.stage = viewport.querySelector<HTMLDivElement>(':scope > .md-preview-stage') ?? viewport;
    this.art = this.stage.querySelector<HTMLDivElement>(':scope > .md-preview-artwork')!;
    this.handles = document.createElement('div');
    this.handles.className = 'md-dg-handles';
    this.marks = document.createElement('div');
    this.marks.className = 'md-dg-marks';
    this.marks.setAttribute('aria-hidden', 'true');
    this.marqueeBox.className = 'md-dg-marquee';
    this.marqueeBox.hidden = true;
    this.marqueeBox.setAttribute('aria-hidden', 'true');
    this.stage.append(this.marks, this.handles, this.marqueeBox);
  }

  /** Attach editing to the SVG already sized and positioned by the preview. */
  bind(edgeKey: (dataId: string) => string | null, graph?: Graph) {
    const svg = this.svg = this.art.querySelector('svg');
    this.nodes = nodeElements(this.art);
    this.edges = bindEdges(this.art, edgeKey);
    this.drop = null;
    this.geometry = svg?.getScreenCTM && graph
      ? new DiagramGeometry(svg, graph, this.nodes, this.edges) : null;
  }

  unbind() {
    this.dropMark(null);
    this.mark(new Set(), null);
    this.svg?.querySelectorAll('.md-dg-hit, .md-dg-wire-preview').forEach((el) => el.remove());
    this.svg?.querySelectorAll('[data-md-edge]').forEach((el) => el.removeAttribute('data-md-edge'));
    this.svg = null;
    this.nodes.clear();
    this.edges.clear();
    this.geometry = null;
  }

  destroy() {
    this.events.abort();
    this.unbind();
    this.setEmpty(null);
    this.marks.remove();
    this.handles.remove();
    this.marqueeBox.remove();
    this.dom.classList.remove('md-dg-canvas', 'md-dg-movable');
    for (const name of ['tabindex', 'role', 'aria-roledescription', 'aria-label']) this.dom.removeAttribute(name);
  }

  /** Paint selected shapes or a connector, and the connection source. */
  mark(selected: ReadonlySet<string>, from: string | null, edge: string | null = null) {
    for (const [id, g] of this.nodes) {
      g.classList.toggle('md-dg-sel', selected.has(id));
      g.classList.toggle('md-dg-from', id === from);
    }
    for (const [key, p] of this.edges) p.classList.toggle('md-dg-esel', key === edge);
    this.marked = { selected, from };
    this.drawMarks();
  }

  private drawMarks(drop: string | null = null) {
    const boxes: HTMLElement[] = [];
    const add = (id: string | null, cls: string) => {
      const b = id ? this.boxOf(id) : null;
      if (!b) return;
      const el = document.createElement('div');
      el.className = `md-dg-mark ${cls}`;
      Object.assign(el.style, { left: `${b.left - 4}px`, top: `${b.top - 4}px`, width: `${b.width + 8}px`, height: `${b.height + 8}px` });
      boxes.push(el);
    };
    add(this.marked.from, 'md-dg-mark-from');
    for (const id of this.marked.selected) if (id !== this.marked.from) add(id, 'md-dg-mark-sel');
    add(drop, 'md-dg-mark-drop');
    this.marks.replaceChildren(...boxes);
  }

  /** Draw a box in client coordinates and collect the visible shapes that touch it. */
  marquee(start: Point, end: Point): string[] {
    const canvas = this.dom.getBoundingClientRect();
    const x = Math.max(canvas.left, Math.min(canvas.right, end.x));
    const y = Math.max(canvas.top, Math.min(canvas.bottom, end.y));
    const left = Math.min(start.x, x);
    const top = Math.min(start.y, y);
    const right = Math.max(start.x, x);
    const bottom = Math.max(start.y, y);
    const stage = this.stage.getBoundingClientRect();
    this.marqueeBox.hidden = false;
    Object.assign(this.marqueeBox.style, {
      left: `${left - stage.left}px`, top: `${top - stage.top}px`,
      width: `${right - left}px`, height: `${bottom - top}px`,
    });
    const hits: string[] = [];
    for (const [id, node] of this.nodes) {
      const box = node.getBoundingClientRect();
      if (box.width && box.height && box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom) hits.push(id);
    }
    return hits;
  }

  clearMarquee() { this.marqueeBox.hidden = true; }

  /** Drop highlight: a step, a link or the whole canvas; null clears it. */
  dropMark(t: DropTarget | null) {
    this.drop?.classList.remove('md-dg-drop');
    this.drop = t?.kind === 'node' ? this.nodes.get(t.id) ?? null : t?.kind === 'edge' ? this.edges.get(t.key) ?? null : null;
    this.drop?.classList.add('md-dg-drop');
    this.drawMarks(t?.kind === 'node' ? t.id : null);
    this.dom.classList.toggle('md-dg-drop-canvas', t?.kind === 'canvas');
  }

  /** The centred "Add first step" panel, or null to remove it. */
  setEmpty(el: HTMLElement | null) {
    if (el === this.empty) return;
    this.empty?.remove();
    this.empty = el;
    if (el) this.dom.append(el);
  }

  element(id: string): SVGGElement | null { return this.nodes.get(id) ?? null; }
  hasEdge(key: string): boolean { return this.edges.has(key); }

  /** The selected artwork's screen bounds for nearby chrome. */
  selectionBounds(node: string | null, edge: string | null): DOMRect {
    return (node ? this.nodes.get(node) : edge ? this.edges.get(edge) : this.svg)?.getBoundingClientRect()
      ?? this.dom.getBoundingClientRect();
  }

  selectedBounds(ids: Iterable<string>): DOMRect | undefined {
    const box = enclose([...ids].flatMap(id => {
      const rect = this.nodes.get(id)?.getBoundingClientRect();
      return rect?.width ? [rect] : [];
    }));
    return box && new DOMRect(box.left, box.top, box.right - box.left, box.bottom - box.top);
  }

  /** Convert screen bounds to the shared stage coordinates used by editing overlays. */
  boxOf(id: string) { return this.boxOfElement(this.nodes.get(id)); }

  boxOfElement(element?: Element | null) {
    return element ? this.boxOfRect(element.getBoundingClientRect()) : null;
  }

  boxOfRect(rect: DOMRect) {
    const stage = this.stage.getBoundingClientRect();
    return { left: rect.left - stage.left, top: rect.top - stage.top, width: rect.width, height: rect.height };
  }
}
