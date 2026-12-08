// Pointer interaction for marquee selection, group movement, and connector editing. On an editorial drawing (the Guide's published
// geometry, geometry.fixed) a drag does not move artwork: it becomes a HandChange (handLayout.ts), previewed as ghosts and written as
// `%% md-layout` lines on release.
import { LAYOUT_LIMIT, translateLayout, type DiagramLayout, type Point } from '../model/layout';
import type { GEdge } from '../model/types';
import type { DiagramGeometry } from './geometry';
import { nodeAt, type CanvasView } from './view';
import { enclose, snap, type Guide } from './arrangement';
import type { Bounds } from './routing';
import type { HandChange } from './handLayout';

type Handle = 'connect' | 'from' | 'to' | 'bend' | 'corner';
type Gesture =
  | { kind: 'move'; ids: ReadonlySet<string>; bends: ReadonlySet<string> }
  | { kind: 'marquee'; keep: ReadonlySet<string> }
  | { kind: 'connect'; id: string }
  | { kind: 'corner'; edge: GEdge; index: number }
  | { kind: 'from' | 'to' | 'bend'; edge: GEdge };

/** The editorial canvas's hand layout, supplied by the editor while the drawing is the Guide's geometry. */
export interface HandActions {
  /** Route corners of a link (image coordinates), where its bend handles sit. */
  corners(edge: GEdge): Point[];
  /** The drawing after `change`: boxes of the nodes that move and the polyline of the links that bend. */
  preview(change: HandChange): { boxes: Bounds[]; path: string } | null;
  commit(change: HandChange): void;
}

interface Actions {
  available(): boolean;
  node(id: string): boolean;
  group(target: EventTarget | null): ReadonlySet<string> | null;
  clickToConnect(): boolean;
  layout(): DiagramLayout;
  selected(): ReadonlySet<string>;
  select(ids: ReadonlySet<string>): void;
  internalBends(ids: ReadonlySet<string>): ReadonlySet<string>;
  move(ids: ReadonlySet<string>, layout: DiagramLayout): void;
  connect(from: string, to: string): void;
  reconnect(edge: GEdge, end: 'from' | 'to', target: string): void;
  bend(edge: GEdge, at: Point): void;
  onDrag(): void;
  repaint(): void;
  hand?(): HandActions | null;
}

const THRESHOLD = 4;
const limit = (n: number) => Math.max(-LAYOUT_LIMIT, Math.min(n, LAYOUT_LIMIT));

export class DiagramGestures {
  private handles = document.createElement('div');
  private guides = document.createElement('div');
  private ghosts = document.createElement('div');
  private drag: {
    gesture: Gesture; pointer: number; start: Point; initial: Point; geometry: DiagramGeometry;
    positions: Map<string, Point>; moved: boolean; snap?: { moving: Bounds; others: Bounds[]; tolerance: Point };
  } | null = null;
  private suppressClick = false;

  constructor(private canvas: CanvasView, private actions: Actions) {
    this.handles.className = 'md-dg-drag-handles';
    this.guides.className = 'md-dg-guides';
    this.guides.setAttribute('aria-hidden', 'true');
    this.ghosts.className = 'md-dg-ghosts';
    this.ghosts.setAttribute('aria-hidden', 'true');
    canvas.stage.append(this.handles, this.guides, this.ghosts);
    const c = canvas.dom;
    const options = { signal: canvas.events.signal };
    c.addEventListener('pointerdown', (e) => this.down(e), options);
    c.addEventListener('pointermove', (e) => this.update(e), options);
    c.addEventListener('pointerup', (e) => this.up(e), options);
    c.addEventListener('pointercancel', (e) => { if (e.pointerId === this.drag?.pointer) this.cancel(); }, options);
    c.addEventListener('lostpointercapture', (e) => { if (e.pointerId === this.drag?.pointer) this.cancel(); }, options);
    c.addEventListener('pointerleave', () => { if (!this.drag?.moved) this.drag = null; }, options);
    c.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || !this.drag) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.cancel();
    }, { ...options, capture: true });
    for (const type of ['click', 'dblclick']) c.addEventListener(type, (e) => {
      if (!this.suppressClick || (e as MouseEvent).detail === 0) return;
      e.stopImmediatePropagation();
      e.preventDefault();
    }, { ...options, capture: true });
  }

  destroy() {
    this.cancel();
    this.handles.remove();
    this.guides.remove();
    this.ghosts.remove();
  }

  paint(id: string | null, edge?: GEdge) {
    const geo = this.canvas.geometry;
    this.canvas.dom.classList.toggle('md-dg-movable', !!geo?.movable);
    this.handles.replaceChildren();
    if (!geo || this.drag?.moved) return;
    const stage = this.canvas.stage.getBoundingClientRect();
    const add = (kind: Handle, p: Point | null, text: string, title: string, index?: number) => {
      const at = p && geo.client(p);
      if (!at) return;
      const h = document.createElement('span');
      h.className = 'md-dg-drag-handle';
      h.dataset.diagramGrip = kind;
      h.dataset.diagramSubject = id ?? edge?.key;
      if (index !== undefined) h.dataset.diagramIndex = String(index);
      h.title = title;
      h.textContent = text;
      h.style.left = `${at.x - stage.left}px`;
      h.style.top = `${at.y - stage.top}px`;
      this.handles.append(h);
    };
    if (id) add('connect', geo.connectionPort(id), '', 'Drag to connect');
    if (edge) {
      const from = geo.edgePoint(edge.key, 0);
      const to = geo.edgePoint(edge.key, 1);
      add('from', from, '', 'Drag to reconnect the start');
      add('to', to, '', 'Drag to reconnect the end');
      const bend = edge.id && this.actions.layout().bends.get(edge.id);
      const hand = geo.fixed ? this.actions.hand?.() : null;
      const corners = hand?.corners(edge) ?? [];
      if (corners.length) corners.forEach((c, i) => add('corner', c, '', 'Drag to move the bend, onto the line to remove it', i));
      else if (!geo.fixed || hand) add('bend', bend || geo.edgePoint(edge.key, 0.5), '', geo.fixed ? 'Drag along to change the length, sideways to bend the connector' : 'Drag to bend the connector');
    }
    this.edge = edge;
  }

  private edge?: GEdge;

  private down(e: PointerEvent) {
    this.suppressClick = false;
    if (e.button !== 0 || !e.isPrimary || this.drag || !this.actions.available() || this.actions.clickToConnect()) return;
    const geometry = this.canvas.geometry;
    const initial = geometry?.point(e.clientX, e.clientY);
    if (!geometry || !initial) return;
    const grip = e.target instanceof HTMLElement ? e.target.dataset.diagramGrip as Handle | undefined : undefined;
    const subject = e.target instanceof HTMLElement ? e.target.dataset.diagramSubject : undefined;
    let gesture: Gesture | null = null;
    if (grip === 'connect' && subject) gesture = { kind: 'connect', id: subject };
    else if (grip === 'corner' && this.edge && this.edge.key === subject) gesture = { kind: 'corner', edge: this.edge, index: Number((e.target as HTMLElement).dataset.diagramIndex) };
    else if (grip && grip !== 'connect' && grip !== 'corner' && this.edge?.key === subject && this.edge) gesture = { kind: grip, edge: this.edge };
    else if (!grip && e.target instanceof Element) {
      const id = nodeAt(e.target, this.actions.node);
      const selected = this.actions.selected();
      const ids = id ? (selected.has(id) ? selected : new Set([id])) : this.actions.group(e.target);
      if (ids?.size && (geometry.movable || (geometry.fixed && this.actions.hand?.()))) {
        gesture = { kind: 'move', ids, bends: this.actions.internalBends(ids) };
      } else if (!ids && !e.target.closest('button, input, select, .md-dg-first, [data-md-edge], path.flowchart-link')) {
        gesture = { kind: 'marquee', keep: e.shiftKey ? this.actions.selected() : new Set() };
      }
    }
    if (!gesture) return;
    const bounds = [...geometry.nodeBounds()];
    const moving = gesture.kind === 'move' && enclose(bounds.filter(([id]) => gesture.ids.has(id)).map(([, box]) => box));
    const near = moving && geometry.point(e.clientX + 5, e.clientY + 5);
    const magnets = moving && near && gesture.kind === 'move' ? {
      moving, others: bounds.filter(([id]) => !gesture.ids.has(id)).map(([, box]) => box),
      tolerance: { x: Math.abs(near.x - initial.x), y: Math.abs(near.y - initial.y) },
    } : undefined;
    this.drag = {
      snap: magnets, gesture, pointer: e.pointerId, start: { x: e.clientX, y: e.clientY }, initial, geometry,
      positions: geometry.positions(), moved: false,
    };
  }

  private update(e: PointerEvent) {
    const d = this.drag;
    if (!d || d.pointer !== e.pointerId) return null;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) < THRESHOLD) return null;
      d.moved = true;
      this.suppressClick = true;
      this.canvas.dom.setPointerCapture(e.pointerId);
      this.canvas.dom.focus({ preventScroll: true });
      this.canvas.dom.classList.add('md-dg-dragging');
      this.canvas.dom.classList.toggle('md-dg-selecting', d.gesture.kind === 'marquee');
      this.actions.onDrag();
    }
    e.preventDefault();
    e.stopPropagation();
    const g = d.gesture;
    if (g.kind === 'marquee') {
      const selection = new Set([...g.keep, ...this.canvas.marquee(d.start, { x: e.clientX, y: e.clientY }).filter(this.actions.node)]);
      this.canvas.mark(selection, null);
      return { selection } as const;
    }
    const p = d.geometry.point(e.clientX, e.clientY);
    if (!p) return null;
    const point = { x: limit(p.x), y: limit(p.y) };
    const hand = d.geometry.fixed ? this.actions.hand?.() : null;
    if (hand && (g.kind === 'move' || g.kind === 'bend' || g.kind === 'corner')) {
      const change: HandChange = g.kind === 'move' ? { kind: 'move', ids: g.ids, delta: { x: p.x - d.initial.x, y: p.y - d.initial.y } }
        : g.kind === 'corner' ? { kind: 'corner', from: g.edge.from, to: g.edge.to, index: g.index, at: p }
          : { kind: 'bend', from: g.edge.from, to: g.edge.to, start: d.initial, at: p };
      this.drawGhosts(d.geometry, hand.preview(change));
      if (g.kind === 'move') this.canvas.mark(g.ids, null);
      return { change } as const;
    }
    const layout = this.actions.layout();
    if (g.kind === 'move') {
      const delta = { x: p.x - d.initial.x, y: p.y - d.initial.y };
      const aligned = d.snap && !e.altKey ? snap(d.snap.moving, d.snap.others, delta, d.snap.tolerance) : { delta, guides: [] };
      const moved = translateLayout({ nodes: d.positions, bends: layout.bends }, g.ids, g.bends, aligned.delta);
      this.drawGuides(d.geometry, aligned.guides);
      d.geometry.draw(moved);
      this.canvas.mark(g.ids, null);
      return { moved } as const;
    }
    if (g.kind === 'bend') {
      d.geometry.draw(layout, { key: g.edge.key, point });
      this.actions.repaint();
    } else {
      const id = 'id' in g ? g.id : g.kind === 'from' ? g.edge.to : g.edge.from;
      const target = nodeAt(document.elementFromPoint(e.clientX, e.clientY), this.actions.node);
      d.geometry.preview(id, point);
      this.canvas.dropMark(target ? { kind: 'node', id: target } : null);
    }
    return { point } as const;
  }

  /** The drawing a hand change would give: dashed boxes where nodes land, a dashed line where links run. */
  private drawGhosts(geometry: DiagramGeometry, ghost: { boxes: Bounds[]; path: string } | null) {
    const stage = this.canvas.stage.getBoundingClientRect();
    this.ghosts.replaceChildren(...(ghost?.boxes ?? []).flatMap((b) => {
      const a = geometry.client({ x: b.left, y: b.top }), z = geometry.client({ x: b.right, y: b.bottom });
      if (!a || !z) return [];
      const box = document.createElement('i');
      box.style.cssText = `left:${a.x - stage.left}px;top:${a.y - stage.top}px;width:${z.x - a.x}px;height:${z.y - a.y}px`;
      return [box];
    }));
    geometry.previewPath(ghost?.path ?? '');
  }

  private drawGuides(geometry: DiagramGeometry, guides: Guide[]) {
    const stage = this.canvas.stage.getBoundingClientRect();
    this.guides.replaceChildren(...guides.flatMap(({ axis, at, from, to }) => {
      const a = geometry.client(axis === 'x' ? { x: at, y: from } : { x: from, y: at });
      const b = geometry.client(axis === 'x' ? { x: at, y: to } : { x: to, y: at });
      if (!a || !b) return [];
      const line = document.createElement('i');
      line.style.left = `${a.x - stage.left}px`;
      line.style.top = `${a.y - stage.top}px`;
      line.style.width = `${Math.max(1, b.x - a.x)}px`;
      line.style.height = `${Math.max(1, b.y - a.y)}px`;
      return [line];
    }));
  }

  private up(e: PointerEvent) {
    const d = this.drag;
    if (!d || d.pointer !== e.pointerId) return;
    const result = d.moved ? this.update(e) : null;
    const target = result && 'point' in result
      ? nodeAt(document.elementFromPoint(e.clientX, e.clientY), this.actions.node) : null;
    this.stop();
    if (!result) return;
    if ('change' in result && result.change) { this.actions.hand?.()?.commit(result.change); return; }
    const g = d.gesture;
    if (g.kind === 'move' && Math.hypot(e.clientX - d.start.x, e.clientY - d.start.y) < THRESHOLD) {
      d.geometry.draw(this.actions.layout());
      this.actions.repaint();
      return;
    }
    if ('selection' in result && result.selection) this.actions.select(result.selection);
    else if (g.kind === 'move' && 'moved' in result && result.moved) this.actions.move(g.ids, result.moved);
    else if (g.kind === 'connect' && target) this.actions.connect(g.id, target);
    else if ('edge' in g && g.kind !== 'corner') {
      if (g.kind === 'bend' && 'point' in result && result.point) this.actions.bend(g.edge, result.point);
      else if (g.kind !== 'bend' && target) this.actions.reconnect(g.edge, g.kind, target);
    }
  }

  cancel() {
    const d = this.drag;
    if (!d) return;
    this.stop();
    if (d.moved) {
      d.geometry.draw(this.actions.layout());
      this.actions.repaint();
    }
  }

  private stop() {
    const d = this.drag;
    this.drag = null;
    if (!d?.moved) return;
    if (this.canvas.dom.hasPointerCapture(d.pointer)) this.canvas.dom.releasePointerCapture(d.pointer);
    this.canvas.dom.classList.remove('md-dg-dragging', 'md-dg-selecting');
    this.canvas.clearMarquee();
    this.guides.replaceChildren();
    this.ghosts.replaceChildren();
    d.geometry.preview('', null);
    this.canvas.dropMark(null);
    this.actions.repaint();
  }
}
