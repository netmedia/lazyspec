// Shared pieces of the editorial lane diagrams: sizes, step/edge/lane reading from Mermaid's SVG, text drawing. No layout.
// The article image (mermaidEditorialLanes.ts) and the phone image (mermaidEditorialLanePhone.ts) both build on it.
// Depends: a laid-out SVG inside the document · Exports: readLanes(), readSteps(), readEdges(), text(), num(), attrs(), sizes

import { measure } from './mermaidEditorialWrap';
import { laneOrder, parseStepText, type StepText } from './mermaidEditorialLaneModel';

export const NS = 'http://www.w3.org/2000/svg';
export const R = 17; // numbered or optional step
export const R_END = 6; // unnumbered step: a small ring
export const PAD = 4; // viewBox margin
export const PANEL_R = 16;
export const CHEVRON = 5.5;
export const TITLE = { size: 14, weight: 700 };
export const SUB = { size: 13, weight: 400 };
export const NAME = { size: 15, weight: 700 };

export interface Rect { x: number; y: number; w: number; h: number }
export interface Step extends StepText {
  id: string; el: SVGGElement; circle: SVGCircleElement; lane: number; accent: boolean; optional: boolean; col: number; x: number; y: number; r: number;
}
export interface Edge { path: SVGPathElement; from: Step; to: Step; dashed: boolean; arrow: boolean }

export const num = (n: number) => +n.toFixed(2);
export const attrs = (el: Element, values: Record<string, string | number>) => { for (const [k, v] of Object.entries(values)) el.setAttribute(k, String(v)); };

export function readLanes(svg: SVGSVGElement, source: string): { title: string; el: SVGGElement; box: Rect }[] | null {
  const order = laneOrder(source);
  const clusters = [...svg.querySelectorAll<SVGGElement>('g.cluster')];
  if (order.length !== 2 || clusters.length !== 2) return null;
  const lanes = order.map((id) => {
    const el = clusters.find((cluster) => cluster.id === svg.id + '-' + id);
    const rect = el?.querySelector(':scope > rect');
    const [x, y, w, h] = ['x', 'y', 'width', 'height'].map((k) => Number(rect?.getAttribute(k)));
    const title = el?.querySelector('.cluster-label text')?.textContent?.trim() ?? '';
    return el && title && [x, y, w, h].every(Number.isFinite) ? { title, el, box: { x, y, w, h } } : null;
  });
  return lanes.every((lane) => lane) ? (lanes as NonNullable<(typeof lanes)[number]>[]) : null;
}

export function readSteps(svg: SVGSVGElement, boxes: Rect[]): Step[] | null {
  const steps: Step[] = [];
  for (const el of svg.querySelectorAll<SVGGElement>('g.node')) {
    const id = /-flowchart-(.+)-\d+$/.exec(el.id)?.[1];
    const at = /translate\(\s*(-?[\d.]+)[ ,]+(-?[\d.]+)\s*\)/.exec(el.getAttribute('transform') ?? '');
    const circle = el.querySelector<SVGCircleElement>(':scope > circle');
    const rows = [...el.querySelectorAll('g.label text > tspan')].map((row) => row.textContent ?? '');
    const text = parseStepText(rows);
    if (!id || !at || !circle || !text) return null;
    const x = Number(at[1]), y = Number(at[2]);
    const inside = boxes.flatMap((b, lane) => (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h ? [lane] : []));
    if (inside.length !== 1) return null;
    steps.push({ ...text, id, el, circle, lane: inside[0], accent: el.classList.contains('ask'), optional: false, col: 0, x, y, r: R });
  }
  return steps.length > 1 ? steps : null;
}

export function readEdges(svg: SVGSVGElement, steps: Step[]): Edge[] | null {
  if ([...svg.querySelectorAll('.edgeLabel')].some((label) => label.textContent?.trim())) return null; // edge labels are not part of this look
  const byId = new Map(steps.map((step) => [step.id, step]));
  const edges: Edge[] = [];
  for (const path of svg.querySelectorAll<SVGPathElement>('path[data-id^="L_"]')) {
    const rest = (path.getAttribute('data-id') ?? '').slice(2).replace(/_\d+$/, '');
    let from: Step | undefined, to: Step | undefined;
    for (let k = rest.indexOf('_'); k !== -1 && !(from && to); k = rest.indexOf('_', k + 1)) {
      from = byId.get(rest.slice(0, k));
      to = byId.get(rest.slice(k + 1));
    }
    if (!from || !to) return null;
    const dashed = /edge-pattern-(dotted|dashed)/.test(path.getAttribute('class') ?? '');
    edges.push({ path, from, to, dashed, arrow: path.hasAttribute('marker-end') });
  }
  return edges.length ? edges : null;
}

export function text(doc: Document, cls: string, content: string, y: number, font: { size: number; weight: number }, owner: SVGGElement, x = 0, anchor?: 'start' | 'middle' | 'end'): SVGTextElement {
  const el = doc.createElementNS(NS, 'text');
  attrs(el, { class: cls, 'text-anchor': anchor ?? (x > 0 ? 'start' : 'middle'), y }); // the wide lane name starts at an x
  if (anchor) el.setAttribute('style', 'text-anchor:' + anchor); // Mermaid's node CSS centres every label text, and CSS beats the attribute
  const row = doc.createElementNS(NS, 'tspan');
  attrs(row, { x, textLength: num(measure(owner, content, font)), lengthAdjust: 'spacing' }); // pinned: images fall back to another font
  row.textContent = content;
  el.append(row);
  return el;
}

