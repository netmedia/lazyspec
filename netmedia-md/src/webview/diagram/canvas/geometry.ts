// Projects the Mermaid SVG into canvas coordinates and applies saved or in-progress layout to its existing artwork.
import type { DiagramLayout, Point } from '../model/layout';
import type { Curve, GEdge, Graph } from '../model/types';
import { edgeDataId } from './edges';
import { enclose } from './arrangement';
import { renderedGroupId } from '../model/groupSelection';
import { clearCaptionCrossings } from '../shapes/captionClearance';
import { attachment, center, compactAxis, route, type Bounds } from './routing';

interface Placement {
  el: SVGGraphicsElement;
  original: string | null;
  bounds: Bounds;
  parent: DOMMatrix;
}

function project(m: DOMMatrix, x: number, y: number): Point {
  return new DOMPoint(x, y).matrixTransform(m);
}

function place(el: SVGGraphicsElement, root: DOMMatrix): Placement | null {
  const screen = el.getScreenCTM();
  const parent = (el.parentElement as unknown as SVGGraphicsElement | null)?.getScreenCTM();
  if (!screen || !parent) return null;
  const local = root.multiply(screen);
  const b = el.getBBox();
  const a = project(local, b.x, b.y);
  const z = project(local, b.x + b.width, b.y + b.height);
  return {
    el, original: el.getAttribute('transform'), parent: parent.inverse().multiply(root.inverse()),
    bounds: { left: a.x, top: a.y, right: z.x, bottom: z.y },
  };
}

function move(item: Placement, target?: Point): Bounds {
  if (!target) {
    if (item.original === null) item.el.removeAttribute('transform');
    else item.el.setAttribute('transform', item.original);
    return item.bounds;
  }
  const c = center(item.bounds);
  const x = target.x - c.x;
  const y = target.y - c.y;
  const local = project(item.parent, x, y);
  const zero = project(item.parent, 0, 0);
  item.el.setAttribute('transform', `translate(${local.x - zero.x} ${local.y - zero.y}) ${item.original ?? ''}`);
  return { left: item.bounds.left + x, top: item.bounds.top + y, right: item.bounds.right + x, bottom: item.bounds.bottom + y };
}

function outline(el: SVGGraphicsElement, root: DOMMatrix) {
  return [...el.querySelectorAll<SVGGeometryElement>('.label-container')].flatMap((shape) => {
    const matrix = shape.getScreenCTM?.();
    return matrix && typeof shape.isPointInFill === 'function' ? [{ shape, local: matrix.inverse().multiply(root.inverse()) }] : [];
  });
}

interface DrawnEdge {
  edge: GEdge;
  path: SVGPathElement;
  hit: SVGPathElement | null;
  label: Placement | null;
  original: string;
  matrix: DOMMatrix;
  separation: number;
}

const fmt = (p: Point) => `${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
declare global {
  interface Window {
    __mdMermaidConnector?: (points: Point[], curve: Curve) => string | null;
  }
}

function pathFor(points: Point[], curve: Curve): string {
  return window.__mdMermaidConnector?.(points, curve)
    ?? points.map((p, i) => (i ? 'L' : 'M') + fmt(p)).join(' ');
}

export class DiagramGeometry {
  private nodes = new Map<string, Placement>();
  private bounds = new Map<string, Bounds>();
  private outlines = new Map<string, ReturnType<typeof outline>>();
  private edges = new Map<string, DrawnEdge>();
  private lanes = new Map<string, { rect: SVGRectElement; original: DOMRect; bounds: Bounds; matrix: DOMMatrix; title: Placement | null }>();
  private groupOrder: string[] = [];
  private titles: SVGGElement[] = [];
  private originalBox: string;
  private thumb?: SVGPathElement;
  private canMove = false;
  /** The editorial drawing (flowSvg.ts) is the layout: nodes stay on the spine, links stay orthogonal, and hand layout (md-diagram-layout-v1) does not apply. */
  readonly fixed: boolean;

  constructor(
    private svg: SVGSVGElement,
    private graph: Graph,
    nodes: Iterable<[string, SVGGElement]>,
    paths: Map<string, SVGPathElement>,
    interactive = true,
  ) {
    this.originalBox = svg.getAttribute('viewBox') ?? '';
    this.fixed = svg.hasAttribute('data-md-editorial');
    if (interactive) {
      this.thumb = document.createElementNS(svg.namespaceURI, 'path') as SVGPathElement;
      this.thumb.classList.add('md-dg-wire-preview');
      svg.append(this.thumb);
    }
    const root = svg.getScreenCTM()?.inverse();
    if (!root) return;
    for (const [id, el] of nodes) {
      const item = place(el, root);
      if (item) {
        this.nodes.set(id, item);
        this.bounds.set(id, item.bounds);
        this.outlines.set(id, outline(el, root));
      }
    }
    const drawn = [...svg.querySelectorAll<SVGPathElement>('.edgePaths path:not(.md-dg-hit), path.flowchart-link')];
    const byPath = new Map(graph.edges.map((edge) => [paths.get(edge.key), edge]));
    const allLabels = new Map([...svg.querySelectorAll<SVGGElement>('.edgeLabel .label[data-id]')].map(
      (label) => [edgeDataId(label), label.closest<SVGGElement>('.edgeLabel')],
    ));
    let mapped = 0;
    for (const path of drawn) {
      const svgId = edgeDataId(path);
      const edge = byPath.get(path) ?? this.readOnlyLink(svgId);
      const screen = path.getScreenCTM();
      if (!edge || !screen || !this.nodes.has(edge.from) || !this.nodes.has(edge.to)) continue;
      const next = path.nextElementSibling;
      const label = allLabels.get(svgId);
      this.edges.set(edge.key, {
        edge, path, hit: next?.classList.contains('md-dg-hit') ? next as SVGPathElement : null,
        label: label ? place(label, root) : null, original: path.getAttribute('d') ?? '',
        matrix: screen.inverse().multiply(root.inverse()), separation: 0,
      });
      mapped++;
    }
    const parallel = new Map<string, DrawnEdge[]>();
    for (const item of this.edges.values()) {
      const key = JSON.stringify([item.edge.from, item.edge.to].sort());
      const group = parallel.get(key) ?? [];
      group.push(item);
      parallel.set(key, group);
    }
    for (const group of parallel.values()) group.forEach((item, i) => {
      const orientation = item.edge.from <= item.edge.to ? 1 : -1;
      item.separation = (i - (group.length - 1) / 2) * 20 * orientation;
    });
    for (const group of svg.querySelectorAll<SVGGElement>('g.cluster')) {
      const id = renderedGroupId(graph, group.getAttribute('data-id') ?? group.id);
      const rect = group.querySelector<SVGRectElement>(':scope > rect');
      const item = rect && place(rect, root);
      if (!id || !rect || !item) continue;
      const title = group.querySelector<SVGGElement>(':scope > .cluster-label');
      const caption = title && place(title, root);
      if (title && caption) this.titles.push(title);
      this.lanes.set(id, { rect, original: rect.getBBox(), bounds: item.bounds, matrix: item.parent, title: caption });
    }
    // The source lists enclosing groups first. Size their frames after sizing the inner groups.
    this.groupOrder = graph.lanes.map(lane => lane.id).reverse();
    // Keep Mermaid layout when an endpoint cannot be identified safely.
    this.canMove = mapped === drawn.length && !this.fixed;
  }

  private readOnlyLink(svgId: string | null): GEdge | undefined {
    const pair = svgId && /^L_(.+)_\d+$/.exec(svgId)?.[1];
    if (!pair) return undefined;
    const ends: [string, string][] = [];
    for (let i = pair.indexOf('_'); i >= 0; i = pair.indexOf('_', i + 1)) {
      const from = pair.slice(0, i);
      const to = pair.slice(i + 1);
      if (this.nodes.has(from) && this.nodes.has(to)) ends.push([from, to]);
    }
    if (ends.length !== 1) return undefined;
    const [[from, to]] = ends;
    return { from, to, key: `rendered:${svgId}`, kind: 'arrow', label: '', line: null };
  }

  get movable(): boolean { return this.canMove && this.nodes.size > 0; }

  nodeBounds(): ReadonlyMap<string, Bounds> { return this.bounds; }

  positions(): Map<string, Point> {
    return new Map([...this.bounds].map(([id, box]) => [id, center(box)]));
  }

  point(x: number, y: number): Point | null {
    const screen = this.svg.getScreenCTM();
    return screen ? project(screen.inverse(), x, y) : null;
  }

  client(p: Point): Point | null {
    const screen = this.svg.getScreenCTM();
    return screen ? project(screen, p.x, p.y) : null;
  }

  draw(layout: DiagramLayout, previewBend?: { key: string; point: Point }) {
    if (this.fixed) { layout = { nodes: new Map(), bends: new Map() }; previewBend = undefined; }
    const manual = this.movable && layout.nodes.size > 0;
    this.bounds = new Map([...this.nodes].map(([id, item]) => [id, move(item, manual ? layout.nodes.get(id) : undefined)]));
    for (const [key, item] of this.edges) {
      const { edge, path, hit, label, original, matrix, separation } = item;
      const a = this.bounds.get(edge.from);
      const b = this.bounds.get(edge.to);
      const bend = previewBend?.key === key ? previewBend.point : edge.id ? layout.bends.get(edge.id) : undefined;
      if (!a || !b || (!manual && !bend)) {
        path.setAttribute('d', original);
        hit?.setAttribute('d', original);
        if (label) move(label);
        continue;
      }
      const obstacles = [...this.bounds.values()].filter((box) => box !== a && box !== b);
      let points = route(a, b, obstacles, bend, edge.curve?.startsWith('step'));
      if (separation && points.length === 2) {
        const [p, q] = points;
        const dx = q.x - p.x;
        const dy = q.y - p.y;
        const length = Math.hypot(dx, dy);
        if (length) {
          points = route(a, b, obstacles, {
            x: (p.x + q.x) / 2 - separation * dy / length,
            y: (p.y + q.y) / 2 + separation * dx / length,
          });
        }
      }
      const end = points.length - 1;
      points[0] = this.anchor(edge.from, points[1], points[0], path.hasAttribute('marker-start'));
      points[end] = this.anchor(edge.to, points[end - 1], points[end], path.hasAttribute('marker-end'));
      const local = points.map((p) => project(matrix, p.x, p.y));
      // Interpolate each side separately so the path passes through a dragged bend.
      const curve = edge.curve ?? 'linear';
      const d = bend ? pathFor(local.slice(0, 2), curve) + pathFor(local.slice(1), curve).replace(/^M[^A-Z]+/, '')
        : pathFor(local, curve);
      path.setAttribute('d', d);
      hit?.setAttribute('d', d);
      if (label) move(label, bend ?? this.edgePoint(key, 0.5) ?? undefined);
    }
    this.drawGroups(manual);
  }

  private drawGroups(manual: boolean) {
    if (!this.lanes.size) return;
    const contents = new Map<string, Bounds[]>();
    const include = (id: string | null, box?: Bounds) => {
      if (!id || !box) return;
      const boxes = contents.get(id) ?? [];
      boxes.push(box);
      contents.set(id, boxes);
    };
    for (const node of this.graph.nodes) include(node.lane, this.bounds.get(node.id));
    const parents = new Map(this.graph.lanes.map(lane => [lane.id, lane.parent]));
    for (const id of this.groupOrder) {
      const group = this.lanes.get(id);
      if (!group) {
        include(parents.get(id) ?? null, enclose(contents.get(id) ?? []));
        continue;
      }
      const { rect, original, bounds, matrix, title } = group;
      const children = manual && enclose(contents.get(id) ?? []);
      let box = bounds;
      if (children) {
        const titleWidth = title ? title.bounds.right - title.bounds.left : 0;
        const titleHeight = title ? title.bounds.bottom - title.bounds.top : 0;
        const cx = center(children).x;
        const halfWidth = Math.max((children.right - children.left) / 2 + 18, titleWidth / 2 + 12);
        box = { left: cx - halfWidth, right: cx + halfWidth, top: children.top - titleHeight - 22, bottom: children.bottom + 18 };
        if (title) move(title, { x: cx, y: box.top + 8 + titleHeight / 2 });
      } else if (title) move(title);
      const a = project(matrix, box.left, box.top);
      const b = project(matrix, box.right, box.bottom);
      rect.setAttribute('x', String(children ? a.x : original.x));
      rect.setAttribute('y', String(children ? a.y : original.y));
      rect.setAttribute('width', String(children ? b.x - a.x : original.width));
      rect.setAttribute('height', String(children ? b.y - a.y : original.height));
      include(parents.get(id) ?? null, box);
    }
    clearCaptionCrossings(this.svg, this.titles, true);
  }

  private anchor(id: string, toward: Point, fallback: Point, marker: boolean): Point {
    const item = this.nodes.get(id);
    const bounds = this.bounds.get(id);
    if (!item || !bounds) return fallback;
    const initial = center(item.bounds);
    const current = center(bounds);
    const isInside = (p: Point) => this.outlines.get(id)?.some(({ shape, local }) => {
      const q = project(local, initial.x + p.x - current.x, initial.y + p.y - current.y);
      return shape.isPointInFill(new DOMPoint(q.x, q.y));
    });
    let p = fallback;
    if (isInside(current)) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 10; i++) {
        const t = (lo + hi) / 2;
        const q = { x: current.x + (fallback.x - current.x) * t, y: current.y + (fallback.y - current.y) * t };
        if (isInside(q)) { lo = t; p = q; } else hi = t;
      }
    }
    const length = Math.hypot(toward.x - p.x, toward.y - p.y);
    if (!marker || !length) return p;
    const step = Math.min(4, length / 2) / length;
    return { x: p.x + (toward.x - p.x) * step, y: p.y + (toward.y - p.y) * step };
  }

  compact(layout: DiagramLayout): DiagramLayout | null {
    if (!this.movable || this.bounds.size < 2) return null;
    const bands = [...this.bounds.values()];
    const tighten = (start: 'left' | 'top', end: 'right' | 'bottom', crossStart: 'left' | 'top', crossEnd: 'right' | 'bottom', gap: number) => {
      const labels: { start: number; end: number; size: number }[] = [];
      for (const { edge, label } of this.edges.values()) {
        const a = this.bounds.get(edge.from);
        const b = this.bounds.get(edge.to);
        if (!label || !a || !b || a[crossEnd] < b[crossStart] || b[crossEnd] < a[crossStart]) continue;
        const [first, second] = a[start] <= b[start] ? [a, b] : [b, a];
        labels.push({ start: first[end], end: second[start], size: label.bounds[end] - label.bounds[start] });
      }
      return compactAxis(bands.map((box) => [box[start], box[end]]), gap, labels);
    };
    const x = tighten('left', 'right', 'top', 'bottom', 58);
    const y = tighten('top', 'bottom', 'left', 'right', 36);
    const current = this.positions();
    const map = (points: Map<string, Point>) => new Map([...points].map(([id, at]) => [id, { x: x(at.x), y: y(at.y) }]));
    const nodes = map(current);
    if ([...current].every(([id, at]) => Math.abs(nodes.get(id)!.x - at.x) < 0.1 && Math.abs(nodes.get(id)!.y - at.y) < 0.1)) return null;
    return { nodes, bends: map(layout.bends) };
  }

  resizeBounds(layout: DiagramLayout) {
    if (this.fixed) layout = { nodes: new Map(), bends: new Map() };
    if ((layout.nodes.size && this.movable) || layout.bends.size) {
      // The generated layout can be far larger than the edited drawing. Include the actual labels and routes.
      const bounds = this.svg.getBBox();
      const margin = 28;
      if (bounds.width > 0 && bounds.height > 0) {
        this.svg.setAttribute('viewBox', `${bounds.x - margin} ${bounds.y - margin} ${bounds.width + margin * 2} ${bounds.height + margin * 2}`);
        return;
      }
    }
    this.svg.setAttribute('viewBox', this.originalBox);
  }

  edgePoint(key: string, ratio: number): Point | null {
    const item = this.edges.get(key);
    if (!item) return null;
    const p = item.path.getPointAtLength(item.path.getTotalLength() * ratio);
    return project(item.matrix.inverse(), p.x, p.y);
  }

  preview(id: string, p: Point | null) {
    const b = this.bounds.get(id);
    this.thumb?.setAttribute('d', b && p ? `M${fmt(attachment(b, p))} L${fmt(p)}` : '');
  }

  /** A dashed polyline (SVG path data, image coordinates) over the drawing, e.g. where a link would run after a hand edit; '' clears it. */
  previewPath(d: string) {
    this.thumb?.setAttribute('d', d);
  }

  connectionPort(id: string): Point | null {
    const b = this.bounds.get(id);
    return b ? { x: b.left, y: (b.top + b.bottom) / 2 } : null;
  }
}
