// Editorial lane diagrams, phone image: the two lanes become two side-by-side panels, steps run top-down on rows shared by both
// lanes (a step reached across lanes sits in the same row, so the arrow between lanes turns horizontal). The circles sit on the inner
// side of each panel, next to each other, and their labels on the outer side. Natural width 310px so the text stays 13-14px on a phone.
// Depends: mermaidEditorialLaneRead.ts · Exports: drawPhoneLanes()

import { measure, wrapBalanced } from './mermaidEditorialWrap';
import { laneCss } from './mermaidEditorialLaneStyle';
import {
  CHEVRON, NAME, NS, PAD, PANEL_R, R, R_END, SUB, TITLE, attrs, num, text, type Edge, type Step, type readLanes,
} from './mermaidEditorialLaneRead';

const WIDTH = 292; // both panels
const GAP = 8; // between the panels
const SIDE = 8; // panel edge to the circle (inner side) and to the label (outer side)
const LABEL_GAP = 8; // circle rim to the label
const HEAD = 44; // panel top to the first row
const ROW_MIN = 60;
const FOOT = 8; // last row to the panel bottom
const TITLE_LINE = 18;
const SUB_LINE = 16;

interface Label { title: string[]; sub: string[]; height: number }

/** Draws a two-lane chart in its phone form. The checks of layoutLaneChart have passed and `step.col` is set. */
export function drawPhoneLanes(svg: SVGSVGElement, lanes: NonNullable<ReturnType<typeof readLanes>>, steps: Step[], edges: Edge[], dark: boolean): void {
  const doc = svg.ownerDocument;
  const owner = steps[0].el;
  const panelW = (WIDTH - GAP) / 2;
  const trackX = [panelW - SIDE - R, panelW + GAP + SIDE + R];
  const room = panelW - 2 * SIDE - 2 * R - LABEL_GAP; // the label column, either side
  const rows = [...new Set(steps.map((step) => step.col))].sort((a, b) => a - b); // columns nobody uses disappear

  const labels = new Map<Step, Label>();
  const rowH = rows.map(() => ROW_MIN);
  for (const step of steps) {
    const title = wrapBalanced(step.title.split(' '), (line) => measure(owner, line, TITLE), room);
    const sub = step.sub ? wrapBalanced(step.sub.split(' '), (line) => measure(owner, line, SUB), room) : [];
    const height = title.length * TITLE_LINE + sub.length * SUB_LINE + (sub.length ? 2 : 0);
    labels.set(step, { title, sub, height });
    const row = rows.indexOf(step.col);
    rowH[row] = Math.max(rowH[row], height + 14);
  }
  const rowY: number[] = [];
  let top = HEAD;
  rowH.forEach((h, i) => { rowY[i] = top + h / 2; top += h; });
  const bottom = top + FOOT;

  const style = svg.querySelector('style') ?? svg.insertBefore(doc.createElementNS(NS, 'style'), svg.firstChild);
  style.textContent += laneCss('#' + svg.id, dark);
  svg.querySelector('.edgePaths')?.removeAttribute('clip-path'); // Mermaid cuts holes for its cluster titles
  lanes.forEach((lane, i) => {
    const rect = lane.el.querySelector(':scope > rect')!;
    rect.removeAttribute('style');
    const left = i * (panelW + GAP);
    attrs(rect, { class: 'lane-panel', x: left, y: 0, width: panelW, height: num(bottom), rx: PANEL_R, ry: PANEL_R });
    const label = lane.el.querySelector('.cluster-label')!;
    label.replaceChildren(text(doc, 'lane-name', lane.title, 29, NAME, owner, left + panelW / 2, 'middle'));
    label.removeAttribute('transform');
  });
  for (const step of steps) {
    step.x = trackX[step.lane];
    step.y = rowY[rows.indexOf(step.col)];
    drawStep(step, labels.get(step)!, doc);
  }
  for (const edge of edges) drawEdge(edge, doc);

  attrs(svg, { viewBox: -PAD + ' ' + -PAD + ' ' + (WIDTH + 2 * PAD) + ' ' + num(bottom + 2 * PAD), width: WIDTH + 2 * PAD, height: num(bottom + 2 * PAD) });
}

function drawStep(step: Step, label: Label, doc: Document): void {
  const { el, circle } = step;
  const big = step.number !== null || step.optional;
  step.r = big ? R : R_END;
  el.setAttribute('transform', 'translate(' + num(step.x) + ', ' + num(step.y) + ')');
  el.setAttribute('class', ['node', 'lane-step', step.accent && 'lane-hot', step.optional && 'lane-optional', !big && 'lane-end'].filter(Boolean).join(' '));
  circle.removeAttribute('style');
  attrs(circle, { class: 'lane-ring', r: step.r, cx: 0, cy: 0 });
  const holder = el.querySelector('g.label')!;
  holder.replaceChildren();
  holder.removeAttribute('transform');
  holder.removeAttribute('style');
  if (step.number !== null) holder.append(text(doc, 'lane-num', step.number, 5, TITLE, el));
  // labels sit on the outer side: left of the circle in the first lane (text ends at the circle), right of it in the second
  const side = step.lane === 0 ? -1 : 1;
  const x = side * (R + LABEL_GAP), anchor = side < 0 ? 'end' : 'start';
  let y = -label.height / 2;
  for (const line of label.title) { holder.append(text(doc, 'lane-title', line, y + 13.5, TITLE, el, x, anchor)); y += TITLE_LINE; }
  y += label.sub.length ? 2 : 0;
  for (const line of label.sub) { holder.append(text(doc, 'lane-sub', line, y + 12, SUB, el, x, anchor)); y += SUB_LINE; }
}

function drawEdge(edge: Edge, doc: Document): void {
  const { path, from, to } = edge;
  const hot = from.accent && !edge.dashed;
  path.removeAttribute('style');
  path.removeAttribute('marker-end');
  path.setAttribute('class', ['lane-edge', edge.dashed && 'lane-dashed', hot && 'lane-hot'].filter(Boolean).join(' '));
  if (from.lane === to.lane) { // one straight line down each lane, rim to rim
    attrs(path, { d: 'M' + num(from.x) + ',' + num(from.y + from.r) + 'V' + num(to.y - to.r) });
    return;
  }
  const dir = to.x > from.x ? 1 : -1; // between the lanes the arrow runs sideways, both steps share a row
  const tip = to.x - dir * (to.r + 3); // the arrow's tip stops just outside the ring
  attrs(path, { d: 'M' + num(from.x + dir * from.r) + ',' + num(from.y) + 'H' + num(tip) });
  if (!edge.arrow) return;
  const head = doc.createElementNS(NS, 'path');
  attrs(head, { class: ['lane-arrow', hot && 'lane-hot'].filter(Boolean).join(' '),
    d: 'M' + num(tip - dir * CHEVRON) + ',' + num(from.y - CHEVRON) + 'L' + num(tip) + ',' + num(from.y) + 'L' + num(tip - dir * CHEVRON) + ',' + num(from.y + CHEVRON) });
  path.after(head);
}
