// The inspector of the visual diagram editor, rebuilt from the Graph on every change and shown only while something is
// selected: for a step its label, symbol (all 53 Mermaid shapes grouped by family, business names), lane, outgoing links with
// label inputs and remove, Connect to… and Delete step; for a link its label, style, "Insert step here" and Remove link.
// Every change is one `edit` (a pure model op); text goes in through value/textContent only. Text fields stop every key
// (sync.ts rule) except ⌘S, which commits the field and passes on to the document save.
import { removeEdge, setEdgeCurve, setEdgeKind, setEdgeLabel, setLabel, setLane, setShape } from '../model/ops';
import { CURVES, EDGE_OPERATORS, EDGE_TYPES, type Curve, type EdgeKind, type GEdge, type GNode, type Graph, type OpResult } from '../model/types';
import { SHAPES, isDecision, resolveShape } from '../shapes/catalog';
import { FAMILIES } from '../shapes/families';
import type { FamilyKey } from '../shapes/families';
import { fromEditable, isSaveKey, toEditable } from '../canvas/inline';

export interface InspectorActions {
  /** Apply one pure model op as one document edit. */
  edit(op: (g: Graph) => Graph | OpResult): void;
  startConnect(id: string): void;
  remove(id: string): void;
  /** Insert a Process on the link and rename it. */
  insertOn(key: string): void;
  /** Remove the link (one edit) and clear the selection. */
  removeLink(key: string): void;
  hasBend?(edge: GEdge): boolean;
  resetBend?(edge: GEdge): void;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text) e.textContent = text;
  return e;
}

function button(text: string, onClick: () => void, cls = 'md-dg-btn'): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.dataset.inspectorField = text;
  b.addEventListener('click', onClick);
  return b;
}

/** A labelled control: `<label><span>text</span>control</label>`. */
function field(text: string, control: HTMLElement): HTMLLabelElement {
  const l = el('label', 'md-dg-field');
  control.dataset.inspectorField = text;
  l.append(el('span', '', text), control);
  return l;
}

/** Commit text explicitly or when the browser advances focus. Escape cancels a dirty draft. */
function textField(input: HTMLInputElement, value: string, commit: () => void) {
  input.value = input.defaultValue = value;
  input.addEventListener('change', commit);
  input.addEventListener('keydown', (e) => {
    if (isSaveKey(e)) { commit(); return; }
    if (e.key === 'Tab' || (e.key === 'Escape' && !e.isComposing && input.value === input.defaultValue)) return;
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { e.preventDefault(); input.value = input.defaultValue; }
  });
}

const plain = (label: string) => label.replace(/<br\s*\/?>/gi, ' ');

/** All shapes grouped by family, business names; an unknown shape name is kept as its own option. */
export function symbolSelect(current: string, onChange: (key: string) => void): HTMLSelectElement {
  const s = el('select', 'md-dg-symbol');
  const now = resolveShape(current)?.key;
  for (const fam of Object.keys(FAMILIES) as FamilyKey[]) {
    const group = el('optgroup');
    group.label = FAMILIES[fam].name;
    for (const def of SHAPES.filter((d) => d.family === fam)) {
      const o = el('option', '', def.name);
      o.value = def.key;
      o.title = def.use;
      o.selected = def.key === now;
      group.append(o);
    }
    if (group.children.length) s.append(group);
  }
  if (!now) {
    const o = el('option', '', `${current} (Mermaid)`);
    o.value = current;
    o.selected = true;
    s.prepend(o);
  }
  s.addEventListener('change', () => { if (s.value !== current) onChange(s.value); });
  return s;
}

function laneControl(g: Graph, node: GNode, a: InspectorActions): HTMLElement {
  if (!g.lanes.length) return el('p', 'md-dg-empty', 'Add a group from the Groups menu.');
  const s = el('select', 'md-dg-lane');
  const none = el('option', '', 'No group');
  none.value = '';
  s.append(none);
  for (const l of g.lanes) {
    const o = el('option', '', plain(l.label));
    o.value = l.id;
    o.selected = l.id === node.lane;
    s.append(o);
  }
  s.addEventListener('change', () => a.edit((gr) => setLane(gr, node.id, s.value || null)));
  return field('Group', s);
}

const KINDS = Object.entries(EDGE_TYPES).map(([op, label]) => [
  Object.keys(EDGE_OPERATORS).find((key) => EDGE_OPERATORS[key as keyof typeof EDGE_OPERATORS] === op) ?? op,
  label,
]);

function curveControl(edge: GEdge, actions: InspectorActions): HTMLElement {
  const select = el('select', 'md-dg-curve');
  select.add(new Option('Diagram default', '', false, !edge.curve));
  select.setAttribute('aria-label', 'Curve');
  for (const curve of CURVES) {
    const label = ({ linear: 'Straight', step: 'Stepped', stepBefore: 'Step before', stepAfter: 'Step after',
      bumpX: 'Horizontal curve', bumpY: 'Vertical curve', catmullRom: 'Catmull–Rom' } as Partial<Record<Curve, string>>)[curve]
      ?? curve[0].toUpperCase() + curve.slice(1);
    select.add(new Option(label, curve, false, curve === edge.curve));
  }
  select.addEventListener('change', () => actions.edit((g) => setEdgeCurve(g, edge.key, (select.value || undefined) as Curve | undefined)));
  return field('Curve', select);
}

function edgeView(g: Graph, edge: GEdge, box: HTMLElement, a: InspectorActions) {
  const name = (id: string) => plain(g.nodes.find((n) => n.id === id)?.label ?? id);
  box.append(el('h3', '', 'Selected link'));
  box.append(el('p', 'md-dg-route', `${name(edge.from)} → ${name(edge.to)}`));
  const input = el('input', 'md-dg-input md-dg-elabel');
  input.type = 'text';
  input.placeholder = isDecision(g.nodes.find((n) => n.id === edge.from)?.shape ?? '') ? 'Yes / No' : 'optional';
  let now = edge.label;
  const commit = () => {
    const v = input.value.trim();
    if (v === now) return;
    now = v;
    a.edit((gr) => setEdgeLabel(gr, edge.key, v));
  };
  textField(input, edge.label, commit);
  box.append(field('Label', input));
  const kind = el('select', 'md-dg-kind');
  for (const [k, text] of KINDS) {
    const o = el('option', '', text);
    o.value = k;
    o.selected = k === edge.kind;
    kind.append(o);
  }
  kind.addEventListener('change', () => a.edit((gr) => setEdgeKind(gr, edge.key, kind.value as EdgeKind)));
  box.append(field('Line type', kind), curveControl(edge, a));
  const row = el('div', 'md-dg-row');
  row.append(button('Insert step here', () => a.insertOn(edge.key)), button('Remove link', () => a.removeLink(edge.key)));
  if (a.hasBend?.(edge)) row.prepend(button('Auto route', () => a.resetBend?.(edge)));
  box.append(row);
}

function nodeView(g: Graph, node: GNode, box: HTMLElement, a: InspectorActions) {
  box.append(el('h3', '', 'Selected step'));
  const label = el('input', 'md-dg-input md-dg-label');
  label.type = 'text';
  let labelNow = node.label;
  const commitLabel = () => {
    const next = fromEditable(label.value);
    if (!next || next === labelNow) return;
    labelNow = next;
    a.edit((gr) => setLabel(gr, node.id, next));
  };
  textField(label, toEditable(node.label), commitLabel);
  box.append(field('Label', label));
  box.append(field('Symbol', symbolSelect(node.shape, (key) => a.edit((gr) => setShape(gr, node.id, key)))));
  const def = resolveShape(node.shape);
  if (def) box.append(el('p', 'md-dg-empty', def.use));
  box.append(laneControl(g, node, a));

  const decision = isDecision(node.shape);
  const links = el('div', 'md-dg-links');
  links.append(el('span', 'md-dg-caption', decision ? 'Branches (answer → next step)' : 'Next steps (label optional)'));
  const out = g.edges.filter((e) => e.from === node.id);
  if (!out.length) links.append(el('p', 'md-dg-empty', 'None yet.'));
  for (const edge of out) {
    const target = g.nodes.find((n) => n.id === edge.to);
    const row = el('div', 'md-dg-link');
    const to = el('span', 'md-dg-to', `→ ${target ? plain(target.label) : edge.to}`);
    const input = el('input', 'md-dg-input');
    input.type = 'text';
    input.placeholder = decision ? 'Yes / No' : 'label';
    input.setAttribute('aria-label', `Label of the link to ${target ? plain(target.label) : edge.to}`);
    let now = edge.label;
    const commit = () => {
      const v = input.value.trim();
      if (v === now) return;
      now = v;
      a.edit((gr) => setEdgeLabel(gr, edge.key, v));
    };
    textField(input, edge.label, commit);
    input.dataset.inspectorField = `link-label:${edge.id ?? edge.key}`;
    const x = button('×', () => a.edit((gr) => removeEdge(gr, edge.key)), 'md-dg-x');
    x.dataset.inspectorField = `link-remove:${edge.id ?? edge.key}`;
    x.setAttribute('aria-label', `Remove the link to ${target ? plain(target.label) : edge.to}`);
    row.append(to, input, x);
    links.append(row);
  }
  box.append(links);
  const row = el('div', 'md-dg-row');
  row.append(button('Connect to…', () => a.startConnect(node.id)), button('Delete step', () => a.remove(node.id)));
  box.append(row);
  box.append(el('p', 'md-dg-empty', `Mermaid id: ${node.id}`));
}

/** Fill `box` for the selected step or link (replaces its children); returns false (and leaves it empty) when nothing is selected. */
export function renderInspector(box: HTMLElement, g: Graph, selected: string | null, a: InspectorActions, edgeKey: string | null = null): boolean {
  const active = document.activeElement as HTMLElement | null;
  const focused = box.contains(active) ? active?.dataset.inspectorField : undefined;
  const scroll = box.scrollTop;
  box.replaceChildren();
  const node = selected ? g.nodes.find((n) => n.id === selected) : undefined;
  const edge = !node && edgeKey ? g.edges.find((e) => e.key === edgeKey) : undefined;
  if (node) nodeView(g, node, box, a);
  else if (edge) edgeView(g, edge, box, a);
  if (focused) {
    const next = [...box.querySelectorAll<HTMLElement>('[data-inspector-field]')].find((el) => el.dataset.inspectorField === focused);
    (next ?? box).focus({ preventScroll: true });
    if (next instanceof HTMLInputElement && active instanceof HTMLInputElement)
      next.setSelectionRange(active.selectionStart, active.selectionEnd);
  }
  box.scrollTop = scroll;
  return !!(node || edge);
}

export class SelectionInspector {
  readonly dom = el('aside', 'md-dg-inspector');
  private dismissed = false;
  private available = false;

  constructor(private readonly changed: (available: boolean, open: boolean) => void) {
    this.dom.setAttribute('aria-label', 'Selection');
    this.dom.tabIndex = -1;
    this.dom.hidden = true;
  }

  selectionChanged(reveal: boolean) { this.dismissed = !reveal; }

  bind(host: HTMLElement, canvas: HTMLElement, signal: AbortSignal) {
    const otherTool = (event: Event) => {
      if (event.target instanceof Element && !event.target.closest('.md-dg-inspector, .md-dg-properties')) this.dismiss();
    };
    host.addEventListener('pointerdown', otherTool, { signal });
    host.addEventListener('focusin', otherTool, { signal });
    canvas.addEventListener('md-diagram-pan', () => this.dismiss(), { signal });
    canvas.addEventListener('wheel', () => this.dismiss(), { signal, passive: true });
  }

  dismiss() {
    this.dismissed = true;
    if (this.dom.hidden) return;
    this.setOpen(false);
  }

  toggle(open: () => void) {
    if (!this.dom.hidden) { this.dismiss(); return; }
    this.dismissed = false;
    open();
    if (!this.dom.hidden) this.dom.focus({ preventScroll: true });
  }

  update(graph: Graph | null, node: string | null, edge: string | null, actions: InspectorActions) {
    this.available = !!graph && !!(node || edge);
    const open = !this.dismissed && !!graph && this.available && renderInspector(this.dom, graph, node, actions, edge);
    if (!open) this.dom.replaceChildren();
    this.setOpen(open);
  }

  private setOpen(open: boolean) {
    this.dom.hidden = this.dom.inert = !open;
    this.changed(this.available, open);
  }
}

/** Place the inspector alongside the selection where possible and keep it in the host pane. */
export function positionInspector(panel: HTMLElement, host: HTMLElement, anchor: DOMRect, toolbar: { top: number; bottom: number }) {
  const origin = host.getBoundingClientRect();
  const width = panel.offsetWidth, height = panel.offsetHeight;
  const gap = 12;
  const roomRight = window.innerWidth - anchor.right - 2 * gap;
  const roomLeft = anchor.left - 2 * gap;
  let left = origin.right - width;
  let top = anchor.bottom + gap;
  if (origin.bottom + 2 * gap + height <= window.innerHeight) {
    top = origin.bottom + gap;
  } else if (roomRight >= width || roomLeft >= width) {
    left = roomRight >= width ? anchor.right + gap : anchor.left - width - gap;
    top = anchor.top;
  } else if (top + height > window.innerHeight - gap && anchor.top - height - gap >= gap) {
    top = anchor.top - height - gap;
  }
  let minTop = Math.max(gap, toolbar.bottom + gap);
  let maxTop = window.innerHeight - height - gap;
  if (minTop > maxTop && toolbar.top >= height + 2 * gap) {
    minTop = gap;
    maxTop = toolbar.top - height - gap;
  }
  panel.style.left = `${Math.max(gap, Math.min(left, window.innerWidth - width - gap)) - origin.left}px`;
  panel.style.top = `${Math.min(maxTop, Math.max(minTop, top)) - origin.top}px`;
}

// Pan only enough to keep the selected artwork within the canvas after Properties opens.
export function revealInspectedSelection(viewport: HTMLElement, selection: DOMRect) {
  const pane = viewport.getBoundingClientRect();
  const shift = (start: number, end: number, min: number, max: number) => {
    const near = min + 10, far = max - 10;
    if (end - start > far - near) return start - near;
    return end > far ? end - far : Math.min(0, start - near);
  };
  const left = shift(selection.left, selection.right, pane.left, pane.right);
  const top = shift(selection.top, selection.bottom, pane.top, pane.bottom);
  if (Math.abs(left) >= 1 || Math.abs(top) >= 1) viewport.scrollBy({ left, top, behavior: 'instant' });
}
