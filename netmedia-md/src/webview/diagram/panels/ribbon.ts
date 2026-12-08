// Property panels of the full-size top bar (a Word-like ribbon), acting on the current selection: Step (Symbol, Lane) and,
// beside the Lines styles, the selected connector's Curve and Label. Controls are disabled when the selection has none of
// it, and re-read whenever the selection or the diagram changes. Every change is one edit through `RibbonHost.edit`.
import { setEdgeCurve, setEdgeLabel, setLane, setShape } from '../model/ops';
import { CURVES, type Curve, type Graph, type OpResult } from '../model/types';
import { SHAPES, resolveShape } from '../shapes/catalog';
import { FAMILIES, type FamilyKey } from '../shapes/families';
import { group } from './header';

export interface RibbonHost {
  graph(): Graph | null;
  step(): string | null;
  link(): string | null;
  edit(op: (g: Graph) => Graph | OpResult): void;
}

const control = <T extends HTMLElement>(el: T, label: string, cls: string): T => {
  el.className = `md-dg-input ${cls}`;
  el.setAttribute('aria-label', label);
  el.title = label;
  el.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') return; // ⌘S still saves
    e.stopPropagation();
    if (e.key === 'Enter' && el instanceof HTMLInputElement) { e.preventDefault(); el.blur(); }
  });
  return el;
};
const option = (value: string, text: string) => Object.assign(document.createElement('option'), { value, textContent: text });

export function installRibbon(header: HTMLElement, h: RibbonHost): { refresh(): void } {
  const symbol = control(document.createElement('select'), 'Symbol of the selected step', 'md-dg-rb-symbol');
  for (const fam of Object.keys(FAMILIES) as FamilyKey[]) {
    const og = Object.assign(document.createElement('optgroup'), { label: FAMILIES[fam].name });
    og.append(...SHAPES.filter((s) => s.family === fam).map((s) => option(s.key, s.name)));
    if (og.children.length) symbol.append(og);
  }
  const lane = control(document.createElement('select'), 'Group of the selected step', 'md-dg-rb-lane');
  const curve = control(document.createElement('select'), 'Curve of the selected connector', 'md-dg-rb-curve');
  curve.append(option('', 'Curve: default'), ...CURVES.map((c) => option(c, c)));
  const label = control(Object.assign(document.createElement('input'), { type: 'text', placeholder: 'Connector label' }), 'Label of the selected connector', 'md-dg-rb-label');

  symbol.addEventListener('change', () => { const id = h.step(); if (id) h.edit((g) => setShape(g, id, symbol.value)); });
  lane.addEventListener('change', () => { const id = h.step(); if (id) h.edit((g) => setLane(g, id, lane.value || null)); });
  curve.addEventListener('change', () => { const key = h.link(); if (key) h.edit((g) => setEdgeCurve(g, key, (curve.value || undefined) as Curve | undefined)); });
  label.addEventListener('change', () => { const key = h.link(); if (key) h.edit((g) => setEdgeLabel(g, key, label.value)); });

  const step = group('Step', 'md-dg-group-step', symbol, lane);
  header.querySelector('.md-dg-group-lines')?.before(step);
  header.querySelector('.md-dg-group-lines')?.after(group('Connector properties', 'md-dg-group-connector', curve, label));

  const refresh = () => {
    const g = h.graph();
    const node = g && h.step() ? g.nodes.find((n) => n.id === h.step()) : undefined;
    const edge = g && h.link() ? g.edges.find((e) => e.key === h.link()) : undefined;
    symbol.disabled = lane.disabled = !node;
    curve.disabled = label.disabled = !edge;
    if (node) symbol.value = resolveShape(node.shape)?.key ?? 'rect';
    lane.replaceChildren(option('', 'No group'), ...(g?.lanes ?? []).map((l) => option(l.id, l.label)));
    lane.value = node?.lane ?? '';
    if (edge) curve.value = edge.curve ?? '';
    if (document.activeElement !== label) label.value = edge?.label ?? '';
  };
  refresh();
  return { refresh };
}
