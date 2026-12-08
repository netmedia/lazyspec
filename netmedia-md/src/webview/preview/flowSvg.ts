// Draw a laid-out flowchart scene as an SVG string: the same shapes, fonts and colours as the Guide's published image (svg-writer.php, tokens
// from shared/diagramContract.ts FLOW_TOKENS), in the element structure the preview and the diagram canvas already bind to (Mermaid's:
// `g.node[data-id] > .label-container`, `.edgePaths path[data-id="L_a_b_0"]`, `.edgeLabels .label[data-id] > rect.background`), so selection,
// rename, drag handles and the geometry export work unchanged. One stylesheet scoped to the svg id; every text line pinned to its measured width.
// Depends: flowTypes.ts, flowMetrics.ts, shared/diagramContract.ts · Exports: flowSvg(), FlowSvgOptions
import { FLOW, FLOW_TOKENS } from '../../shared/diagramContract';
import { itemIcon, itemWeight, num, type FlowItem, type FlowScene } from './flowTypes';
import { textWidth } from './flowMetrics';

export interface FlowSvgOptions { id: string; dark: boolean }

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const points = (list: [number, number][]) => list.map(([x, y]) => num(x) + ',' + num(y)).join(' ');

/** The one stylesheet, every selector under `#id` so it never leaks into the page. */
function style(id: string, dark: boolean): string {
  const p = FLOW_TOKENS.palette[dark ? 'dark' : 'light'], f = FLOW_TOKENS.font, s = FLOW_TOKENS.stroke;
  const rules: [selectors: string, body: string][] = [
    ['text', `font:${f.size}px ${f.family};text-anchor:middle;fill:${p.ink}`],
    ['.label-container', `fill:${p.node};stroke:${p.line};stroke-width:${s.node};stroke-linejoin:round`],
    ['.k text', `font-weight:${f.decisionWeight}`],
    ['.o .label-container', `fill:${p.end};stroke:none`],
    ['.x .label-container', `fill:none;stroke:${p.soft};stroke-dasharray:${s.exitDash}`],
    ['.x text', `fill:${p.muted}`],
    ['.u text', 'text-decoration:underline 1px;text-underline-offset:3px;text-decoration-skip-ink:none'],
    ['.edgePaths path', `fill:none;stroke:${p.edge};stroke-width:${s.link};stroke-linecap:round;marker-end:url(#${id}-a)`],
    ['.edgePaths .d', `stroke:${p.soft};stroke-dasharray:${s.dottedDash}`],
    ['.edgePaths .n, .edgePaths .md-dg-hit', 'marker-end:none'],
    ['.edgeLabels rect', `fill:${p.canvas};stroke:none`],
    ['.edgeLabels text', `fill:${p.muted};font-size:${f.labelSize}px`],
    ['.link-icon', `fill:none;stroke:${p.accent};stroke-width:${s.icon};stroke-linecap:round;stroke-linejoin:round`],
    ['marker path', `fill:${p.edge};stroke:${p.edge};stroke-width:1.5;stroke-linejoin:round`],
  ];
  return rules.map(([selectors, body]) => `${selectors.split(', ').map((sel) => `#${id} ${sel}`).join(',')}{${body}}`).join('');
}

const text = (x: number, y: number, line: string, width: number) =>
  `<tspan x="${num(x)}" y="${num(y)}" textLength="${num(width, 0.1)}">${esc(line)}</tspan>`;

function outline(item: FlowItem): string {
  const x = item.cx - item.w / 2, y = item.cy - item.h / 2;
  if (item.diamond) {
    return `<polygon class="label-container" points="${points([[item.cx, y], [x + item.w, item.cy], [item.cx, y + item.h], [x, item.cy]])}"/>`;
  }
  if (item.hex) {
    const m = item.h * FLOW.hexSlant;
    const hex: [number, number][] = [[x + m, y], [x + item.w - m, y], [x + item.w, item.cy], [x + item.w - m, y + item.h], [x + m, y + item.h], [x, item.cy]];
    return `<polygon class="label-container" points="${points(hex)}"/>`;
  }
  const r = item.round ? item.h / 2 : FLOW.boxR; // a start is rounded, a step a rectangle
  return `<rect class="label-container" x="${num(x)}" y="${num(y)}" width="${num(item.w)}" height="${num(item.h)}" rx="${num(r)}"/>`;
}

/** One step or decision: its shape, its text lines (centred as a group with the link icon) and the icon. */
function node(item: FlowItem, scene: FlowScene, id: string): string {
  const classes = ['node', item.kind === 'ask' ? 'k' : item.kind === 'outcome' ? 'o' : '', item.exit ? 'x' : '', item.linked && !item.diamond ? 'u' : '']
    .filter(Boolean).join(' ');
  const icon = itemIcon(item, scene.metrics);
  const x = item.cx - icon / 2; // text and icon read as one group, centred in the node
  const weight = itemWeight(item);
  const last = item.lines.length - 1;
  const lines = item.lines.map((line, i) => text(x, item.cy + (i - last / 2) * FLOW.lineH + FLOW.baseline, line, textWidth(line, FLOW.textSize, weight)));
  const mark = item.linked && !item.diamond
    ? `<g class="link-icon" transform="translate(${num(item.cx + (item.textW + icon) / 2 - FLOW.icon / 2)} ${num(item.cy)})"><circle r="6.4"/><path d="M0-3.4V3.4M-2.9.7 0 3.6l2.9-2.9"/></g>`
    : '';
  return `<g class="${classes}" id="${esc(id)}-flowchart-${esc(item.id)}-0" data-id="${esc(item.id)}">${outline(item)}<text>${lines.join('')}</text>${mark}</g>`;
}

/** The scene as an SVG string. `id` scopes the stylesheet and the arrowhead marker; the text is escaped, nothing else is interpolated. */
export function flowSvg(scene: FlowScene, { id, dark }: FlowSvgOptions): string {
  const m = FLOW_TOKENS.marker;
  const pairs = new Map<string, number>();
  const edges = scene.links.map((l) => {
    const pair = l.from.id + '_' + l.to.id;
    const n = pairs.get(pair) ?? 0;
    pairs.set(pair, n + 1);
    const cls = ['flowchart-link', l.dotted ? 'd' : '', l.arrow ? '' : 'n'].filter(Boolean).join(' ');
    return { l, dataId: `L_${pair}_${n}`, cls };
  });
  const paths = edges.map(({ l, dataId, cls }) => `<path class="${cls}" id="${esc(id)}-${esc(dataId)}" data-id="${esc(dataId)}" d="${l.d}"/>`).join('');
  const labels = edges.filter(({ l }) => l.label !== null).map(({ l, dataId }) => {
    const w = l.labelW + 2 * FLOW.labelPad;
    return `<g class="edgeLabel"><g class="label" data-id="${esc(dataId)}"><rect class="background" x="${num(l.lx - w / 2)}" y="${num(l.ly - FLOW.labelH / 2)}"`
      + ` width="${num(w)}" height="${num(FLOW.labelH)}" rx="${FLOW.labelR}"/><text>${text(l.lx, l.ly + FLOW.baseline, l.label!, textWidth(l.label!, FLOW.labelSize))}</text></g></g>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" id="${esc(id)}" width="${scene.width}" height="${scene.height}" viewBox="0 0 ${scene.width} ${scene.height}"`
    + ` role="graphics-document document" aria-roledescription="flowchart-v2" data-md-editorial="1">`
    + `<style>${style(id, dark)}</style>`
    + `<marker id="${esc(id)}-a" viewBox="${m.viewBox}" refX="5" refY="5" markerWidth="${m.size}" markerHeight="${m.size}" markerUnits="userSpaceOnUse" orient="auto"><path d="${m.path}"/></marker>`
    + `<g class="edgePaths">${paths}</g><g class="edgeLabels">${labels}</g><g class="nodes">${scene.items.map((i) => node(i, scene, id)).join('')}</g></svg>`;
}
