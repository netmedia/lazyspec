// A chart's source → what the flowchart layout core reads (FlowInput), or the reason the editorial layout leaves the chart to Mermaid.
// Same subset the Guide renderer draws: flowchart TD, boxes, rounded steps, hexagons and diamonds, arrows and dotted links, `class a,b ask|outcome`,
// `%% guide-link` and other comments, accTitle / accDescr. Styling lines (classDef, style, linkStyle, click), subgraphs and other shapes stay Mermaid's.
// Depends: diagram/model (parse, catalog) · Exports: flowInputFromSource(), linkedNodeIds()
import { parseFlowchartCached } from '../diagram/model/parse';
import { resolveShape } from '../diagram/shapes/catalog';
import type { FlowInput } from './flowTypes';

const LINK_COMMENT = /^\s*%%[ \t]+guide-link[ \t]+([\w-]{1,80})[ \t]+#[a-z0-9][a-z0-9-]{0,159}[ \t]*$/gm;
const CLASS_LINE = /^class\s+([A-Za-z0-9_]+(?:\s*,\s*[A-Za-z0-9_]+)*)\s+([\w-]+)$/;
const ALLOWED_RAW = /^(?:%%(?!\{)|class\b|accTitle\b|accDescr\b)/;
const SHAPES: Record<string, FlowInput['nodes'][number]['shape']> = { rect: 'box', rounded: 'round', diam: 'diamond', hex: 'hex' };

/** Nodes whose `%% guide-link <id> #anchor` comment gives them the link icon and underline (the first 20, as the Guide image does). */
export const linkedNodeIds = (source: string): Set<string> => new Set([...source.matchAll(LINK_COMMENT)].slice(0, 20).map((m) => m[1]));

export function flowInputFromSource(source: string): FlowInput | string {
  const parsed = parseFlowchartCached(source);
  if (!parsed.ok) return parsed.reason;
  const g = parsed.graph;
  if (g.dir !== 'TD' && g.dir !== 'TB') return 'only top-down flowcharts are drawn';
  if (g.lanes.length) return 'a flowchart with subgraphs is not drawn';
  const classes = new Map<string, string[]>();
  for (const { text } of g.raw) {
    const line = text.trim();
    if (!line) continue;
    if (!ALLOWED_RAW.test(line)) return `"${line.split(/\s/)[0]}" is not drawn by the editorial layout`;
    const m = CLASS_LINE.exec(line);
    if (m) for (const id of m[1].split(/\s*,\s*/)) classes.set(id, [...(classes.get(id) ?? []), m[2]]);
  }
  const linked = linkedNodeIds(source);
  const nodes: FlowInput['nodes'] = [];
  for (const n of g.nodes) {
    const shape = SHAPES[resolveShape(n.shape)?.key ?? ''];
    if (!shape) return `the shape of "${n.id}" is not drawn by the editorial layout`;
    const own = classes.get(n.id) ?? [];
    nodes.push({
      id: n.id, text: n.label.replace(/<br\s*\/?>/gi, ' ').replace(/\s+/g, ' ').trim() || n.id, shape,
      kind: own.includes('ask') ? 'ask' : own.includes('outcome') ? 'outcome' : '', linked: linked.has(n.id),
    });
  }
  const edges: FlowInput['edges'] = [];
  for (const e of g.edges) {
    const arrow = e.kind === 'arrow' || e.kind === 'dotted' || e.kind === '-->' || e.kind === '-.->';
    const open = e.kind === 'open' || e.kind === '---' || e.kind === '-.-';
    if (!arrow && !open) return 'only plain and dotted links are drawn by the editorial layout';
    edges.push({
      from: e.from, to: e.to, label: e.label.trim() === '' ? null : e.label.replace(/\s+/g, ' ').trim(),
      dotted: e.kind === 'dotted' || e.kind === '-.->' || e.kind === '-.-', arrow,
    });
  }
  return { nodes, edges };
}
