// Visual flowchart controls reuse the preview canvas and apply each model edit through the Markdown transaction host.
export const KEPT_LINE_NOTE = 'Also used in a line the visual editor keeps as written; edit it in Source.';
import { parseFlowchart, scanFlowchart } from './model/parse';
import { applyGraph } from './model/patch';
import { readLayout, writeLayout, type DiagramLayout, type Point } from './model/layout';
import { addStepAfter, connect, identifyEdge, insertBetween, reconnectEdge, removeEdge, removeNode, setDirection } from './model/ops';
import type { GEdge, Graph, OpResult } from './model/types';
import { isDecision } from './shapes/catalog';
import { DiagramGestures } from './canvas/gestures';
import { handScene } from './canvas/handLayout';
import { clearHandLayout, clearRoute, createHandActions, hasHandLayout, pruneHandLayout } from './canvas/handActions';
import { readOverrides } from '../../shared/diagramContract';
import { CanvasView, nodeAt } from './canvas/view';
import { edgeAt, edgeKeyOf } from './canvas/edges';
import { positionRename, renameInline } from './canvas/inline';
import { applyLabel, groupAt, labelBox, labelTarget, labelText, type LabelTarget } from './canvas/labels';
import { canvasKey, escapeKey, historyKey, type CanvasActions } from './canvas/keys';
import { handleSpots, renderHandles } from './canvas/handles';
import { dropTargetAt, wireDrop, type DropTarget } from './canvas/drop';
import { Header } from './panels/header';
import { openIn } from './panels/popover';
import { firstStepPanel } from './panels/shapePicker';
import { openQuickAdd } from './panels/quickAdd';
import { arrange } from './canvas/arrangement';
import { groupMembers, groupSelection } from './model/groupSelection';
import { positionInspector, revealInspectedSelection, SelectionInspector } from './panels/inspector';
import { isSuper } from './superEdit';
export type RenderResult = { svg: string; error?: undefined } | { svg?: undefined; error: string };
import type { VisualControl as DiagramHost } from '../preview/previewBlock';
export type { DiagramHost };
interface EditorOptions { select?: string | null; viewport: HTMLDivElement }
const isOpResult = (r: Graph | OpResult): r is OpResult => !('nodes' in r);
const plain = (label: string) => label.replace(/<br\s*\/?>/gi, ' ');
export class DiagramEditor {
  readonly dom = document.createElement('div');
  private canvas: CanvasView;
  private gestures: DiagramGestures;
  private layout = readLayout('');
  private header: Header;
  private inspector = new SelectionInspector((available, open) => this.header.setProperties(available, open));
  private hint = document.createElement('div');
  private first: HTMLElement;
  private text = '';
  private graph: Graph | null = null;
  private problem = '';
  private selection: ReadonlySet<string> = new Set();
  private get sel(): string | null { return this.selection.size === 1 ? this.selection.values().next().value ?? null : null; }
  private selEdge: string | null = null;
  private from: string | null = null;
  private renameNext: string | null = null;
  private renaming: (ReturnType<typeof renameInline> & { target: LabelTarget }) | null = null;
  private artworkReady = false;
  private note = '';
  private destroyed = false;
  private resize: ResizeObserver | null = null;

  constructor(text: string, private host: DiagramHost, opts: EditorOptions) {
    this.canvas = new CanvasView(opts.viewport);
    this.dom.className = 'md-dg-editor';
    this.dom.setAttribute('role', 'group');
    this.dom.setAttribute('aria-label', 'Visual diagram editor');
    this.header = new Header(this.dom, {
      zoomControls: host.zoomControls,
      copyImage: host.copyImage,
      arrange: {
        fit: () => this.fitSelection(),
        group: label => this.makeGroup(label),
        arrange: action => {
          const bounds = this.canvas.geometry?.nodeBounds();
          const nodes = bounds && this.artworkReady && arrange(bounds, this.selection, action);
          if (nodes) this.changeLayout({ nodes, bends: this.layout.bends });
          this.focus();
        },
      },
      pick: (shape) => this.pick(shape),
      setDir: (dir) => this.edit((g) => setDirection(g, dir)),
      edit: (op) => this.edit(op),
      compact: () => {
        const layout = this.canvas.geometry?.compact(this.layout);
        this.note = layout ? '' : 'The current layout is already compact.';
        if (layout) this.changeLayout(layout); else this.paint();
        this.focus();
      },
      resetLayout: () => {
        this.changeLayout(readLayout(''));
        this.commit(clearHandLayout(this.text)); // the editorial drawing's hand layout (`%% md-layout` lines) goes too
        this.focus();
      },
      properties: () => this.inspector.toggle(() => { openIn(this.dom)?.close(); this.inspect(); }),
      source: () => host.source(),
      done: () => host.done(),
    });
    this.first = firstStepPanel((key) => this.addAfter(null, key));
    this.hint.className = 'md-dg-hint';
    this.hint.setAttribute('aria-live', 'polite');
    this.dom.append(this.header.dom, this.inspector.dom, this.hint);

    const c = this.canvas.dom;
    this.gestures = new DiagramGestures(this.canvas, {
      available: () => this.artworkReady,
      node: (id) => this.has(id),
      group: target => this.groupSelectionAt(target),
      clickToConnect: () => !!this.from,
      layout: () => this.layout,
      selected: () => this.selection,
      select: (ids) => this.selectNodes(ids, false),
      internalBends: (ids) => new Set(this.graph?.edges.flatMap((edge) =>
        edge.id && ids.has(edge.from) && ids.has(edge.to) && this.layout.bends.has(edge.id) ? [edge.id] : [],
      )),
      move: (ids, layout) => { if (ids !== this.selection) this.selectNodes(ids, false); this.changeLayout(layout); },
      connect: (from, to) => this.edit((g) => connect(g, from, to)),
      reconnect: (edge, end, target) => this.edit((g) => {
        const graph = reconnectEdge(g, edge.key, end, target);
        return { graph, select: edge.key };
      }),
      bend: (edge, at) => this.edit((g) => identifyEdge(g, edge.key), (graph) => {
        const id = graph.edges.find((item) => item.key === edge.key)?.id;
        return id ? { ...this.layout, bends: new Map(this.layout.bends).set(id, at) } : this.layout;
      }),
      repaint: () => this.paint(),
      hand: () => (this.artworkReady && this.canvas.geometry?.fixed && handScene(this.text) ? this.handActions : null),
      onDrag: () => { if (!host.dockInspector) this.inspector.dismiss(); },
    });
    const options = { signal: this.canvas.events.signal };
    if (!host.dockInspector) this.inspector.bind(this.dom, c, options.signal);
    c.addEventListener('click', (e) => this.click(e), options);
    c.addEventListener('dblclick', (e) => {
      if (!this.graph || !this.artworkReady) return;
      const target = labelTarget(e.target, this.graph);
      if (target) this.rename(target);
    }, options);
    const keydown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing) return;
      const pop = e.key === 'Escape' && openIn(this.dom);
      if (pop) { e.preventDefault(); e.stopPropagation(); pop.close(true); return; }
      if (e.target === c) { canvasKey(e, this.actions); return; }
      if (historyKey(e, this.actions)) return;
      if (e.target instanceof HTMLSelectElement) return;
      if (escapeKey(e, this.actions) && this.dom.isConnected) this.focus();
    };
    c.addEventListener('keydown', keydown, options);
    this.dom.addEventListener('keydown', keydown, options);
    wireDrop(c, {
      resolve: (t) => this.artworkReady && this.graph ? dropTargetAt(t, (id) => this.has(id), (k) => this.hasEdge(k)) : null,
      highlight: (t) => this.canvas.dropMark(t),
      drop: (t, shape, e) => this.dropOn(t, shape, e),
    }, options.signal);
    const resize = () => { this.paint(); this.positionControls(); this.revealPropertiesSelection(); };
    if (typeof ResizeObserver !== 'undefined') {
      this.resize = new ResizeObserver(resize);
      this.resize.observe(c);
      if (this.canvas.stage !== c) this.resize.observe(this.canvas.stage);
    }
    c.addEventListener('scroll', () => this.positionControls(), { ...options, passive: true });
    window.addEventListener('resize', resize, options);
    window.addEventListener('scroll', () => this.positionControls(), { ...options, passive: true });

    this.load(text);
    if (opts.select && this.has(opts.select)) this.selection = new Set([opts.select]);
    this.refresh();
  }
  /** Hand layout of an editorial drawing: gestures preview it and write `%% md-layout` lines into the fence. */
  private handActions = createHandActions(() => this.text, (next) => this.commit(next));
  private actions: CanvasActions = {
    graph: () => this.graph ?? { keyword: 'flowchart', dir: 'TD', headerLine: 0, nodes: [], edges: [], lanes: [], raw: [], indent: '    ', eol: '\n' },
    selected: () => this.sel,
    hasSelection: () => this.selection.size > 0,
    fitSelection: () => this.fitSelection(),
    selectedEdge: () => this.selEdge,
    connecting: () => this.from !== null,
    select: (id) => this.select(id),
    rename: (id) => this.rename({ kind: 'node', id }),
    renameLink: (id) => this.rename({ kind: 'edge', id }),
    addNext: (id, shape = 'rect') => this.addAfter(id, shape),
    startConnect: (id) => this.startConnect(id),
    cancelConnect: () => { this.from = null; this.paint(); },
    remove: (id) => this.remove([id]),
    removeSelection: () => this.remove([...this.selection]),
    removeLink: (key) => this.removeLink(key),
    undo: () => this.host.undo(),
    redo: () => this.host.redo(),
    close: () => this.host.done(),
  };
  get value(): string { return this.text; }
  get selected(): string | null { return this.sel; }
  get selectedEdge(): string | null { return this.selEdge; }
  setText(text: string) {
    if (this.destroyed || text === this.text) return;
    this.renaming?.discard();
    this.setArtworkPending();
    this.load(text);
    this.refresh();
  }
  setArtworkPending() {
    this.gestures.cancel();
    this.artworkReady = false;
    this.canvas.dom.classList.add('md-dg-updating');
    this.header.setCompactEnabled(false);
  }
  beforeArtworkChange() {
    this.setArtworkPending();
    this.canvas.unbind();
  }
  artworkChanged(error: string | null) {
    this.artworkReady = !error;
    this.canvas.dom.classList.toggle('md-dg-updating', !!error);
    if (!error) {
      const graph = this.graph;
      this.canvas.bind((id) => graph ? edgeKeyOf(id, graph) : null, graph ?? undefined);
    }
    this.afterDraw();
    this.positionControls();
  }
  finishEditing() {
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && (active === this.renaming?.input || this.inspector.dom.contains(active))) active.blur();
  }
  focus() { this.canvas.dom.focus({ preventScroll: true }); }
  addShape(key: string) { this.pick(key); }

  destroy() {
    this.header.destroy();
    this.destroyed = true;
    this.gestures.destroy();
    openIn(this.dom)?.close();
    this.renaming?.discard();
    this.canvas.dom.classList.remove('md-dg-updating');
    this.canvas.destroy();
    this.resize?.disconnect();
  }
  select(id: string | null) {
    this.selectNodes(new Set(id ? [id] : []));
  }
  private selectNodes(ids: ReadonlySet<string>, reveal = true) {
    this.note = '';
    this.selection = new Set([...ids].filter((id) => this.has(id)));
    this.selEdge = null;
    this.from = null;
    this.inspector.selectionChanged(reveal && this.followProperties());
    this.paint();
    this.inspect();
  }
  selectEdge(key: string | null) {
    this.note = '';
    this.selection = new Set();
    this.selEdge = key && this.hasEdge(key) ? key : null;
    this.from = null;
    this.inspector.selectionChanged(this.followProperties());
    this.paint();
    this.inspect();
  }
  edit(op: (g: Graph) => Graph | OpResult, geometry?: (graph: Graph, selected?: string) => DiagramLayout) {
    if (this.destroyed || !this.graph) return;
    this.note = '';
    const r = op(this.graph);
    const after = isOpResult(r) ? r.graph : r;
    const pick = isOpResult(r) ? r.select : undefined;
    const next = applyGraph(this.text, this.graph, after);
    const layout = after.dir === this.graph.dir ? geometry?.(after, pick) ?? this.layout : readLayout('');
    const ids = new Set(after.edges.flatMap((edge) => edge.id ? [edge.id] : []));
    const clean = {
      nodes: new Map([...layout.nodes].filter(([id]) => after.nodes.some((n) => n.id === id))),
      bends: new Map([...layout.bends].filter(([id]) => ids.has(id))),
    };
    const written = next === this.text && !geometry ? next
      : writeLayout(next, clean, after.headerLine, after.eol);
    // hand layout lines (`%% md-layout`) of a step or link that is gone are dropped
    const text = pruneHandLayout(written, new Set(after.nodes.map((n) => n.id)), new Set(after.edges.map((e) => e.from + '>' + e.to)));
    const previous = this.graph.edges.find((edge) => edge.key === this.selEdge);
    const edge = after.edges.find((edge) => edge.key === (pick ?? this.selEdge));
    this.commit(text, pick, edge, previous);
  }
  private changeLayout(layout: DiagramLayout) {
    if (!this.graph) return;
    this.commit(writeLayout(this.text, layout, this.graph.headerLine, this.graph.eol));
  }
  private commit(next: string, pick?: string, edge?: GEdge, previous?: GEdge) {
    if (next === this.text) return;
    this.setArtworkPending();
    this.load(next, edge ?? previous);
    if (pick && this.has(pick)) {
      this.selection = new Set([pick]);
      this.selEdge = null;
    } else if (pick && edge) {
      this.selection = new Set();
    }
    this.from = null;
    this.host.onText(next);
    this.refresh();
  }
  private has(id: string) { return !!this.graph?.nodes.some((n) => n.id === id); }
  private hasEdge(key: string) { return !!this.graph?.edges.some((e) => e.key === key); }

  private load(text: string, selectedLink?: GEdge) {
    const link = selectedLink ?? this.graph?.edges.find((e) => e.key === this.selEdge);
    const same = (e: GEdge) => e.from === link?.from && e.to === link?.to;
    const peers = this.graph?.edges.filter(same) ?? [];
    const offset = link ? Math.max(0, peers.findIndex((e) => e.key === link.key)) : 0;
    this.text = text;
    this.layout = readLayout(text);
    const r = parseFlowchart(text);
    this.graph = r.ok ? r.graph : null;
    this.problem = r.ok ? '' : r.reason;
    this.selection = new Set([...this.selection].filter((id) => this.has(id)));
    if (this.from && !this.has(this.from)) this.from = null;
    const matching = this.graph?.edges.filter(same) ?? [];
    this.selEdge = link
      ? (link.id ? this.graph?.edges.find((e) => e.id === link.id) : matching[offset])?.key ?? null
      : null;
  }
  private refresh() {
    this.dom.dispatchEvent(new Event('md-dg-source-changed'));
    this.header.setGraph(this.graph, !!(this.layout.nodes.size || this.layout.bends.size) || hasHandLayout(this.text));
    this.canvas.setEmpty(this.graph && !this.graph.nodes.length ? this.first : null);
    this.inspect();
    this.paint();
  }
  private afterDraw() {
    this.header.setCompactEnabled(this.artworkReady && !!this.canvas.geometry?.movable && (this.graph?.nodes.length ?? 0) > 1);
    this.paint();
    const id = this.renameNext;
    this.renameNext = null;
    if (id && this.artworkReady && document.activeElement === this.canvas.dom) this.rename({ kind: 'node', id });
  }
  private fitSelection(): boolean {
    const bounds = this.artworkReady && this.canvas.selectedBounds(this.selection);
    if (!bounds || !this.host.fitBounds) return false;
    this.inspector.dismiss();
    this.host.fitBounds(bounds);
    this.focus();
    return true;
  }
  private makeGroup(label: string) {
    const scan = scanFlowchart(this.text);
    if (!scan.ok) return;
    if ([...this.selection].some(id => scan.scan.rawRefs.has(id))) {
      this.note = 'This selection includes steps declared in custom Mermaid lines. Group them in Source.';
      this.paint();
    } else {
      const geo = this.canvas.geometry;
      this.edit(g => groupSelection(g, this.selection, label),
        geo?.movable ? () => ({ ...this.layout, nodes: geo.positions() }) : undefined);
    }
    this.focus();
  }
  private groupSelectionAt(target: EventTarget | null) {
    const id = this.graph && groupAt(target, this.graph);
    return id && this.graph ? new Set(groupMembers(this.graph, id)) : null;
  }
  private paint() {
    this.header.setSelection(this.artworkReady ? this.selection.size : 0, !!this.canvas.geometry?.movable);
    this.canvas.mark(this.selection, this.from, this.selEdge);
    this.paintHandles();
    this.gestures.paint(this.from ? null : this.sel, this.graph?.edges.find((e) => e.key === this.selEdge));
    const status = this.note || (!this.graph ? `${this.problem || 'Visual editing is unavailable.'} Open Source to edit it.`
      : this.from ? 'Select a step to connect. Press Escape to cancel.'
        : this.selection.size > 1 ? `${this.selection.size} steps selected` : '');
    this.hint.toggleAttribute('data-visible', !!status);
    const hint = status || (this.sel ? 'Enter renames · A adds a process · Shift+Enter adds a decision · C connects'
      : this.selEdge ? 'Drag an endpoint to reconnect it or the square to bend the line'
        : 'Select a step or link. Drag from empty space to select several.');
    if (this.hint.textContent !== hint) this.hint.textContent = hint;
  }
  private paintHandles() {
    const node = this.sel && !this.from ? this.graph?.nodes.find((n) => n.id === this.sel) : undefined;
    const box = node ? this.canvas.boxOf(node.id) : null;
    if (!node || !box || !this.graph) { this.canvas.handles.replaceChildren(); return; }
    const id = node.id;
    const connected = this.graph.edges.some((edge) => edge.from === id || edge.to === id);
    renderHandles(this.canvas.handles, handleSpots(this.graph.dir, box, isDecision(node.shape), connected), plain(node.label), {
      add: (label) => this.addAfter(id, 'rect', label || undefined),
      menu: (label, anchor) => this.quickMenu(id, label, anchor),
    });
  }
  private inspect() {
    const opening = this.inspector.dom.hidden;
    this.inspector.update(this.graph, this.sel, this.selEdge, {
      edit: (op) => this.edit(op),
      startConnect: (id) => this.startConnect(id),
      remove: (id) => this.remove([id]),
      insertOn: (key) => this.insertOn(key, 'rect'),
      removeLink: (key) => this.removeLink(key),
      hasBend: (edge) => readOverrides(this.text).route.has(edge.from + '>' + edge.to) || !!(edge.id && this.layout.bends.has(edge.id)),
      resetBend: (edge) => {
        this.commit(clearRoute(this.text, edge.from, edge.to));
        if (!edge.id || !this.layout.bends.has(edge.id)) return;
        const bends = new Map(this.layout.bends);
        bends.delete(edge.id);
        this.changeLayout({ ...this.layout, bends });
      },
    });
    this.positionControls();
    if (opening) this.revealPropertiesSelection();
  }
  private revealPropertiesSelection() {
    if (!this.inspector.dom.hidden && isSuper(this.dom) && !this.dom.classList.contains('md-dg-quiet'))
      revealInspectedSelection(this.canvas.dom, this.canvas.selectionBounds(this.sel, this.selEdge));
  }
  private followProperties() { return !isSuper(this.dom) || !this.inspector.dom.hidden; }
  private positionControls() {
    const toolbar = this.header.pin(!this.host.dockInspector);
    openIn(this.dom)?.reposition();
    if (!this.host.dockInspector && !this.inspector.dom.hidden) {
      positionInspector(this.inspector.dom, this.dom, this.canvas.selectionBounds(this.sel, this.selEdge), toolbar);
    }
    if (!this.renaming || !this.graph) return;
    const box = labelBox(this.canvas, this.graph, this.renaming.target);
    if (box) positionRename(this.renaming.input, this.canvas.stage, box);
  }
  private click(e: MouseEvent) {
    if (!this.artworkReady) return;
    if (e.composedPath().some((n) => n instanceof Element && n.matches('.md-dg-rename, .md-dg-handles, .md-dg-drag-handles, .md-dg-first'))) return;
    const id = nodeAt(e.target, (x) => this.has(x));
    if (this.from) {
      const a = this.from;
      if (id && id !== a) this.edit((g) => connect(g, a, id));
      this.select(a);
      return;
    }
    if (id) {
      if (e.shiftKey) {
        const ids = new Set(this.selection);
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        this.selectNodes(ids);
      } else this.select(id);
      return;
    }
    const group = this.groupSelectionAt(e.target);
    if (group?.size) { this.selectNodes(new Set(e.shiftKey ? [...this.selection, ...group] : group), false); return; }
    if (e.shiftKey) return;
    const key = edgeAt(e.target);
    if (key && this.hasEdge(key)) this.selectEdge(key);
    else this.select(null);
  }
  private startConnect(id: string) {
    if (!this.has(id)) return;
    this.selection = new Set([id]);
    this.selEdge = null;
    this.from = id;
    this.inspector.dismiss();
    this.paint();
    this.focus();
  }
  private pick(shape: string) {
    if (this.selEdge) this.insertOn(this.selEdge, shape);
    else this.addAfter(this.sel, shape);
  }
  private placed(at?: Point) {
    const geo = this.canvas.geometry;
    return at && geo?.movable ? (_: Graph, id?: string) => (id ? { ...this.layout, nodes: geo.positions().set(id, at) } : this.layout) : undefined;
  }
  private addAfter(from: string | null, shape: string, edgeLabel?: string, at?: Point) {
    this.inspector.dismiss();
    const before = this.text;
    this.edit((g) => addStepAfter(g, from, shape, 'New step', edgeLabel), this.placed(at));
    if (this.text !== before && this.sel) this.renameNext = this.sel;
    this.focus();
  }
  private insertOn(key: string, shape: string, at?: Point) {
    this.inspector.dismiss();
    const before = this.text;
    this.edit((g) => insertBetween(g, key, shape), this.placed(at));
    if (this.text !== before && this.sel) this.renameNext = this.sel;
    this.focus();
  }
  /** A dragged symbol: onto a step = add after it; onto a link = insert it there; onto empty canvas = a free step. Both
   *  last two keep the step where it was dropped. */
  private dropOn(t: DropTarget, shape: string, e: DragEvent) {
    const at = this.canvas.geometry?.point(e.clientX, e.clientY) ?? undefined;
    if (t.kind === 'node') this.addAfter(t.id, shape);
    else if (t.kind === 'edge') this.insertOn(t.key, shape, at);
    else this.addAfter(null, shape, undefined, at);
  }
  private quickMenu(id: string, label: string, anchor: HTMLElement) {
    this.inspector.dismiss();
    const add = (key: string, at?: Point) => this.addAfter(id, key, label || undefined, at);
    openQuickAdd(this.dom, this.canvas, anchor, id, add, button => this.header.openMore(button, add));
  }
  private remove(ids: readonly string[]) {
    const scan = scanFlowchart(this.text);
    if (!scan.ok) return;
    const blocked = ids.filter((id) => scan.scan.rawIds.has(id));
    const removable = ids.filter((id) => !scan.scan.rawIds.has(id));
    const previous = ids.length === 1 ? this.graph?.edges.find((e) => e.to === ids[0] && e.from !== ids[0])?.from : undefined;
    if (removable.length) {
      this.edit((g) => removable.reduce(removeNode, g));
      this.selectNodes(new Set(blocked.length ? blocked : previous ? [previous] : []));
      this.focus();
    }
    if (blocked.length) {
      this.note = blocked.length === 1 && ids.length === 1 ? KEPT_LINE_NOTE : 'Steps referenced by custom Mermaid lines were kept. Open Source to remove them.';
      this.paint();
    }
  }
  private removeLink(key: string) {
    this.edit((g) => removeEdge(g, key));
    this.select(null);
    this.focus();
  }
  private rename(target: LabelTarget) {
    if (!this.artworkReady || this.renaming || !this.graph) return;
    const text = labelText(this.graph, target);
    const box = labelBox(this.canvas, this.graph, target);
    if (text === undefined || !box) return;
    if (target.kind === 'edge') this.selectEdge(target.id);
    else this.select(target.kind === 'node' ? target.id : null);
    this.inspector.dismiss();
    const name = { node: 'Step label', edge: 'Connector label', lane: 'Group label' }[target.kind];
    this.renaming = { target, ...renameInline(this.canvas.stage, box, text, (label, keyboard) => {
      this.renaming = null;
      if (label !== null) this.edit(g => applyLabel(g, target, label));
      if (keyboard && !this.destroyed && this.dom.isConnected) this.focus();
    }, { name, allowEmpty: target.kind === 'edge' }) };
  }
}
