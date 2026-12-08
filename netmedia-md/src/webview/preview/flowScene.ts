// Lay out a top-down flowchart (spine with side exits, or fork) as a scene, or say why it is not drawn. A port of flow-scene.php (Guide
// renderer r5): the one layout the Markdown preview, the diagram canvas and the Guide's published image share (contract: shared/diagramContract.ts).
// Drawn: boxes, rounded steps, hexagons and diamonds, every link going exactly one rank down, no cycle, every character measured.
// The article image also applies the fence's hand layout (`%% md-layout`, flowAdjust.ts; the phone image never does).
// Depends: flowTypes, flowSize, flowPlace, flowRoute, flowAdjust, flowMetrics · Exports: layoutFlowchart(), FLOW_LIMITS
import { FLOW, type FlowMetrics, type Overrides } from '../../shared/diagramContract';
import { newItem, phpRound, type FlowInput, type FlowItem, type FlowLink, type FlowScene } from './flowTypes';
import { findSpine, sizeItems } from './flowSize';
import { placeFork, placeSpine, seed } from './flowPlace';
import { measureLabels, route } from './flowRoute';
import { adjust, adjustSides, knownRoutes } from './flowAdjust';
import { textCovered } from './flowMetrics';

/** Larger charts keep the editor's own drawing (the Guide parser refuses them too). */
export const FLOW_LIMITS = { nodes: 60, edges: 120 } as const;

/** Longest-path rank per node; every link must go exactly one rank down. Returns the ranks or the reason. */
function ranks(input: FlowInput): Map<string, number> | string {
  const seen = new Set<string>();
  for (const e of input.edges) {
    const key = e.from + '>' + e.to;
    if (seen.has(key)) return `two links join "${e.from}" and "${e.to}"`;
    seen.add(key);
  }
  const rank = new Map(input.nodes.map((n) => [n.id, 0]));
  for (let pass = 0, limit = input.nodes.length; pass <= limit; pass++) {
    let changed = false;
    for (const e of input.edges) {
      if (rank.get(e.to)! < rank.get(e.from)! + 1) { rank.set(e.to, rank.get(e.from)! + 1); changed = true; }
    }
    if (!changed) break;
    if (pass === limit) return 'the links form a cycle';
  }
  for (const e of input.edges) if (rank.get(e.to)! - rank.get(e.from)! !== 1) return `the link from "${e.from}" to "${e.to}" skips a row`;
  return rank;
}

/** The start order inside each rank: by the position of the first parent, then source order. */
function order(items: FlowItem[], links: FlowLink[]): FlowItem[][] {
  const rows: FlowItem[][] = [];
  for (const item of items) (rows[item.rank] ??= []).push(item);
  const placed = new Set(rows[0]);
  for (let r = 1; r < rows.length; r++) {
    const ordered: FlowItem[] = [];
    for (const parent of rows[r - 1]) {
      for (const l of links) {
        if (l.from === parent && !placed.has(l.to)) { placed.add(l.to); ordered.push(l.to); }
      }
    }
    rows[r] = ordered;
  }
  return rows;
}

/** The scene of one image size (article or phone), or the reason the chart is not drawn. `hand` is the fence's hand layout (article only):
 *  a drawing wider or taller than FLOW.layoutMax with it is drawn without it. */
export function layoutFlowchart(input: FlowInput, m: FlowMetrics, hand?: Overrides): FlowScene | string {
  const o = hand && !m.phone && (hand.side.size || hand.gap.size || hand.move.size || hand.route.size) ? hand : undefined;
  const scene = layout(input, m, o);
  if (o && typeof scene !== 'string' && (scene.width > FLOW.layoutMax || scene.height > FLOW.layoutMax)) return layout(input, m);
  return scene;
}

function layout(input: FlowInput, m: FlowMetrics, o?: Overrides): FlowScene | string {
  if (!input.edges.length) return 'the chart has no links';
  if (input.nodes.length > FLOW_LIMITS.nodes || input.edges.length > FLOW_LIMITS.edges) return 'the chart is too large';
  for (const n of input.nodes) if (!textCovered(n.text)) return `the label of "${n.id}" has a character the font metrics do not cover`;
  for (const e of input.edges) if (e.label !== null && !textCovered(e.label)) return 'an edge label has a character the font metrics do not cover';
  const rank = ranks(input);
  if (typeof rank === 'string') return rank;
  const byId = new Map(input.nodes.map((n) => [n.id, newItem(n, rank.get(n.id)!)]));
  const items = [...byId.values()];
  const links: FlowLink[] = input.edges.map((e) => ({
    from: byId.get(e.from)!, to: byId.get(e.to)!, label: e.label, dotted: e.dotted, arrow: e.arrow, side: 0, labelW: 0, d: '', lx: 0, ly: 0,
  }));
  const rows = order(items, links);
  const spine = m.phone ? null : findSpine(items, links);
  sizeItems(items, links, spine, m);
  measureLabels(links);
  seed(rows, m);
  if (spine) {
    if (o) adjustSides(spine, o);
    placeSpine(spine, links, m);
  } else placeFork(items, links, rows, m);
  if (!o) return finish(items, links, m);
  adjust(items, links, spine, o);
  return finish(items, links, m, knownRoutes(links, o));
}

/** Snap centres to the 0.5 px grid, move the chart to the image origin (margin included, edge labels too), route the lines. */
function finish(items: FlowItem[], links: FlowLink[], metrics: FlowMetrics, routes: Map<string, [number, number][]> = new Map()): FlowScene {
  for (const item of items) { item.cx = phpRound(item.cx * 2) / 2; item.cy = phpRound(item.cy * 2) / 2; }
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const i of items) {
    left = Math.min(left, i.cx - i.w / 2); top = Math.min(top, i.cy - i.h / 2);
    right = Math.max(right, i.cx + i.w / 2); bottom = Math.max(bottom, i.cy + i.h / 2);
  }
  route(links, routes);
  for (const corners of routes.values()) {
    for (const [x, y] of corners) { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  }
  for (const l of links) {
    if (l.label === null) continue;
    const half = l.labelW / 2 + FLOW.labelPad;
    left = Math.min(left, l.lx - half); right = Math.max(right, l.lx + half);
    top = Math.min(top, l.ly - FLOW.labelH / 2); bottom = Math.max(bottom, l.ly + FLOW.labelH / 2);
  }
  left = Math.floor((left - FLOW.pad) * 2) / 2;
  top = Math.floor((top - FLOW.pad) * 2) / 2;
  const width = Math.ceil(right + FLOW.pad - left);
  const height = Math.ceil(bottom + FLOW.pad - top);
  for (const item of items) { item.cx -= left; item.cy -= top; }
  route(links, new Map([...routes].map(([key, corners]) => [key, corners.map(([x, y]) => [x - left, y - top] as [number, number])]))); // again, in image coordinates
  return { width, height, items, links, metrics, originX: left, originY: top };
}
