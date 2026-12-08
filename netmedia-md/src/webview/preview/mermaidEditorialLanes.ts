// Editorial lane diagrams: two lanes of numbered circle steps, one straight line per lane, steps on columns shared by both lanes.
// Source (Mermaid flowchart LR): one subgraph per lane (first = top); a step is a circle "((N<br>Title<br>subtitle))" with the
// number optional; "-.->" marks an optional path (a step reached only by dashed edges is drawn dashed); class "ask" is the red step.
// Mermaid sizes and routes before our theme applies, so every position is recomputed here. Anything that does not fit this shape
// returns false and keeps Mermaid's own drawing. Depends: a laid-out SVG inside the document · Exports: layoutLaneChart()

import { measure } from './mermaidEditorialWrap';
import { laneCss } from './mermaidEditorialLaneStyle';
import { assignColumns } from './mermaidEditorialLaneModel';
import { drawPhoneLanes } from './mermaidEditorialLanePhone';
import {
  CHEVRON, NAME, NS, PAD, PANEL_R, R, R_END, SUB, TITLE, attrs, num, readEdges, readLanes, readSteps, text, type Edge, type Step,
} from './mermaidEditorialLaneRead';

const PANEL_GAP = 16;
const PANEL_PAD = 24; // panel edge to the lane name and to the last label
const NAME_GAP = 28; // lane name to the first label
const LABEL_GAP = 24; // between the labels of neighbouring columns
const PITCH_MIN = 104;
const ABOVE = 59; // top lane: circle centre to the panel top (labels sit above)
const BELOW = 24; // the other side of a circle to its panel edge
const BELOW_LABELS = 65; // bottom lane: circle centre to the panel bottom (labels sit below)

function drawStep(step: Step, doc: Document): void {
  const { el, circle } = step;
  const big = step.number !== null || step.optional;
  step.r = big ? R : R_END;
  el.setAttribute('transform', 'translate(' + num(step.x) + ', ' + num(step.y) + ')');
  el.setAttribute('class', ['node', 'lane-step', step.accent && 'lane-hot', step.optional && 'lane-optional', !big && 'lane-end'].filter(Boolean).join(' '));
  circle.removeAttribute('style');
  attrs(circle, { class: 'lane-ring', r: step.r, cx: 0, cy: 0 });
  const label = el.querySelector('g.label')!;
  label.replaceChildren();
  label.removeAttribute('transform');
  label.removeAttribute('style');
  if (step.number !== null) label.append(text(doc, 'lane-num', step.number, 5, TITLE, el));
  // labels sit on the outer side of the lane, the first line nearest the circle
  const near = R + 11, far = R + 28;
  if (step.lane === 0) {
    if (step.sub) label.append(text(doc, 'lane-sub', step.sub, -near, SUB, el));
    label.append(text(doc, 'lane-title', step.title, step.sub ? -far : -near, TITLE, el));
  } else {
    label.append(text(doc, 'lane-title', step.title, R + 24, TITLE, el));
    if (step.sub) label.append(text(doc, 'lane-sub', step.sub, R + 41, SUB, el));
  }
}

function drawEdge(edge: Edge, doc: Document): void {
  const { path, from, to } = edge;
  const hot = from.accent && !edge.dashed;
  path.removeAttribute('style');
  path.removeAttribute('marker-end');
  path.setAttribute('class', ['lane-edge', edge.dashed && 'lane-dashed', hot && 'lane-hot'].filter(Boolean).join(' '));
  if (from.lane === to.lane) { // one straight line per lane, rim to rim
    attrs(path, { d: 'M' + num(from.x + from.r) + ',' + num(from.y) + 'H' + num(to.x - to.r) });
    return;
  }
  const dir = to.y > from.y ? 1 : -1;
  const tip = to.y - dir * (to.r + 3); // the arrow's tip stops just outside the ring
  attrs(path, { d: 'M' + num(from.x) + ',' + num(from.y + dir * from.r) + 'V' + num(tip) });
  if (!edge.arrow) return;
  const head = doc.createElementNS(NS, 'path');
  attrs(head, { class: ['lane-arrow', hot && 'lane-hot'].filter(Boolean).join(' '),
    d: 'M' + num(from.x - CHEVRON) + ',' + num(tip - dir * CHEVRON) + 'L' + num(from.x) + ',' + num(tip) + 'L' + num(from.x + CHEVRON) + ',' + num(tip - dir * CHEVRON) });
  path.after(head);
}

/** Draws a two-lane step chart; false (nothing touched) when the chart is not one. `dark` picks the palette tokens;
 *  `phone` draws the narrow vertical form (mermaidEditorialLanePhone.ts). */
export function layoutLaneChart(svg: SVGSVGElement, source: string, dark: boolean, phone = false): boolean {
  const lanes = readLanes(svg, source);
  const steps = lanes && readSteps(svg, lanes.map((lane) => lane.box));
  const edges = steps && readEdges(svg, steps);
  if (!lanes || !steps || !edges) return false;
  const columns = assignColumns(steps, edges.map((edge) => ({ from: edge.from.id, to: edge.to.id })));
  if (!columns) return false;
  for (const step of steps) {
    step.col = columns.get(step.id)!;
    const incoming = edges.filter((edge) => edge.to === step);
    step.optional = incoming.length > 0 && incoming.every((edge) => edge.dashed);
  }

  if (phone) {
    drawPhoneLanes(svg, lanes, steps, edges, dark);
    return true;
  }
  const doc = svg.ownerDocument;
  const owner = steps[0].el;
  const widest = Math.max(...steps.map((s) => Math.max(measure(owner, s.title, TITLE), s.sub ? measure(owner, s.sub, SUB) : 0)));
  const pitch = Math.max(PITCH_MIN, Math.ceil(widest) + LABEL_GAP);
  const nameW = Math.ceil(Math.max(...lanes.map((lane) => measure(owner, lane.title, NAME))));
  const edgeOfLabels = pitch / 2 - LABEL_GAP / 2; // half the room one label can take
  const first = PANEL_PAD + nameW + NAME_GAP + edgeOfLabels;
  const width = first + Math.max(...steps.map((s) => s.col)) * pitch + edgeOfLabels + PANEL_PAD;
  const cy = [ABOVE + R, 0];
  const bottomTop = cy[0] + R + BELOW + PANEL_GAP;
  cy[1] = bottomTop + R + BELOW;
  const panels = [{ top: 0, bottom: cy[0] + R + BELOW }, { top: bottomTop, bottom: cy[1] + BELOW_LABELS }];

  const style = svg.querySelector('style') ?? svg.insertBefore(doc.createElementNS(NS, 'style'), svg.firstChild);
  style.textContent += laneCss('#' + svg.id, dark);
  svg.querySelector('.edgePaths')?.removeAttribute('clip-path'); // Mermaid cuts holes for its cluster titles
  lanes.forEach((lane, i) => {
    const rect = lane.el.querySelector(':scope > rect')!;
    rect.removeAttribute('style');
    attrs(rect, { class: 'lane-panel', x: 0, y: panels[i].top, width: num(width), height: panels[i].bottom - panels[i].top, rx: PANEL_R, ry: PANEL_R });
    const label = lane.el.querySelector('.cluster-label')!;
    label.replaceChildren(text(doc, 'lane-name', lane.title, cy[i] + 5, NAME, owner, PANEL_PAD));
    label.removeAttribute('transform');
  });
  for (const step of steps) {
    step.x = first + step.col * pitch;
    step.y = cy[step.lane];
    drawStep(step, doc);
  }
  for (const edge of edges) drawEdge(edge, doc);

  const height = panels[1].bottom;
  attrs(svg, { viewBox: -PAD + ' ' + -PAD + ' ' + num(width + 2 * PAD) + ' ' + num(height + 2 * PAD), width: num(width + 2 * PAD), height: num(height + 2 * PAD) });
  return true;
}
