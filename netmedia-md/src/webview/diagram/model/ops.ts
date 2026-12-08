// Owns the pure edit operations on a flowchart Graph (add/connect/remove/relabel/reshape/lanes/direction).
// Every op returns a new Graph and never mutates its input; unknown ids return the input graph unchanged.

import type { Curve, Direction, EdgeKind, GEdge, GNode, Graph, OpResult } from './types';
import { makeId } from './nodeIds';
import { canStyleLane, type LaneBackground } from './laneBackground';
import { isDecision } from '../shapes/catalog';

function takenIds(g: Graph): Set<string> {
  return new Set([...g.nodes.map((n) => n.id), ...g.lanes.map((l) => l.id)]);
}

function newEdgeKey(g: Graph): string {
  let max = 0;
  for (const e of g.edges) {
    const m = /^new:(\d+)$/.exec(e.key);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `new:${max + 1}`;
}

function decisionLabel(g: Graph, fromId: string): string {
  const out = g.edges.filter((e) => e.from === fromId).map((e) => e.label.trim().toLowerCase());
  if (!out.includes('yes')) return 'Yes';
  if (!out.includes('no')) return 'No';
  return '';
}

/** A new step after `fromId` (or unconnected when null). The link label is `edgeLabel` when given, else Yes then No after a decision. */
export function addStepAfter(g: Graph, fromId: string | null, shape: string, label = 'New step', edgeLabel?: string): OpResult {
  const from = fromId === null ? undefined : g.nodes.find((n) => n.id === fromId);
  if (fromId !== null && !from) return { graph: g };
  const id = makeId(label, takenIds(g));
  const node: GNode = { id, label, shape, syntax: 'classic', lane: from ? from.lane : null, implicit: false, line: null };
  const edges = [...g.edges];
  if (from) {
    const text = edgeLabel ?? (isDecision(from.shape) ? decisionLabel(g, from.id) : '');
    edges.push({ key: newEdgeKey(g), from: from.id, to: id, label: text, kind: 'arrow', line: null });
  }
  return { graph: { ...g, nodes: [...g.nodes, node], edges }, select: id };
}

/** A new step on the link `edgeKey`: from → new keeps the link's label and style, new → to is a plain arrow. */
export function insertBetween(g: Graph, edgeKey: string, shape: string, label = 'New step'): OpResult {
  const old = g.edges.find((e) => e.key === edgeKey);
  const from = old && g.nodes.find((n) => n.id === old.from);
  if (!old || !from) return { graph: g };
  const id = makeId(label, takenIds(g));
  const node: GNode = { id, label, shape, syntax: 'classic', lane: from.lane, implicit: false, line: null };
  const k = Number(newEdgeKey(g).slice(4));
  const edges = g.edges.filter((e) => e !== old);
  edges.push(
    { ...old, key: old.id ? old.key : `new:${k}`, to: id, line: old.id ? old.line : null },
    { key: `new:${k + 1}`, from: id, to: old.to, label: '', kind: 'arrow', line: null },
  );
  return { graph: { ...g, nodes: [...g.nodes, node], edges }, select: id };
}

export function connect(g: Graph, from: string, to: string, label = ''): OpResult {
  const has = (id: string) => g.nodes.some((n) => n.id === id);
  if (!has(from) || !has(to)) return { graph: g };
  if (g.edges.some((e) => e.from === from && e.to === to)) return { graph: g };
  const edge: GEdge = { key: newEdgeKey(g), from, to, label, kind: 'arrow', line: null };
  return { graph: { ...g, edges: [...g.edges, edge] }, select: edge.key };
}

export function removeNode(g: Graph, id: string): Graph {
  if (!g.nodes.some((n) => n.id === id)) return g;
  return {
    ...g,
    nodes: g.nodes.filter((n) => n.id !== id),
    edges: g.edges.filter((e) => e.from !== id && e.to !== id),
  };
}

export function removeEdge(g: Graph, key: string): Graph {
  if (!g.edges.some((e) => e.key === key)) return g;
  return { ...g, edges: g.edges.filter((e) => e.key !== key) };
}

function patchNode(g: Graph, id: string, patch: Partial<GNode>): Graph {
  if (!g.nodes.some((n) => n.id === id)) return g;
  return { ...g, nodes: g.nodes.map((n) => (n.id === id ? { ...n, ...patch } : n)) };
}

function patchEdge(g: Graph, key: string, patch: Partial<GEdge>): Graph {
  if (!g.edges.some((e) => e.key === key)) return g;
  return { ...g, edges: g.edges.map((e) => (e.key === key ? { ...e, ...patch } : e)) };
}

export function setLabel(g: Graph, id: string, label: string): Graph {
  return patchNode(g, id, { label });
}

/** Leaves `syntax` alone; the printer decides how the new shape is written. */
export function setShape(g: Graph, id: string, shape: string): Graph {
  return patchNode(g, id, { shape });
}

export function setLane(g: Graph, id: string, lane: string | null): Graph {
  if (lane !== null && !g.lanes.some((l) => l.id === lane)) return g;
  return patchNode(g, id, { lane });
}

export function setEdgeLabel(g: Graph, key: string, label: string): Graph {
  return patchEdge(g, key, { label });
}

export function setEdgeKind(g: Graph, key: string, kind: EdgeKind): Graph {
  const edge = g.edges.find((edge) => edge.key === key);
  return edge && edge.kind !== kind ? patchEdge(g, key, { kind, operator: undefined }) : g;
}

export function identifyEdge(g: Graph, key: string): Graph {
  const edge = g.edges.find((edge) => edge.key === key);
  if (!edge || edge.id) return g;
  const taken = takenIds(g);
  for (const e of g.edges) if (e.id) taken.add(e.id);
  for (const line of g.raw) for (const match of line.text.matchAll(/([\p{L}\p{N}_-]+)@/gu)) taken.add(match[1]);
  return patchEdge(g, key, { id: makeId('md edge', taken) });
}

export function setEdgeCurve(g: Graph, key: string, curve?: Curve): Graph {
  const edge = g.edges.find((item) => item.key === key);
  if (!edge || edge.curve === curve) return g;
  return patchEdge(curve ? identifyEdge(g, key) : g, key, { curve });
}

export function reconnectEdge(g: Graph, key: string, end: 'from' | 'to', id: string): Graph {
  const edge = g.edges.find((e) => e.key === key);
  if (!edge || edge[end] === id || !g.nodes.some((node) => node.id === id)) return g;
  return patchEdge(identifyEdge(g, key), key, { [end]: id });
}

export function addLane(g: Graph, label: string, parent: string | null = null): OpResult {
  if (parent !== null && !g.lanes.some((l) => l.id === parent)) return { graph: g };
  const id = makeId(label, takenIds(g));
  const lane = { id, label, parent, dir: null, line: null, endLine: null };
  return { graph: { ...g, lanes: [...g.lanes, lane] }, select: id };
}

export function renameLane(g: Graph, id: string, label: string): Graph {
  if (!g.lanes.some((l) => l.id === id)) return g;
  return { ...g, lanes: g.lanes.map((l) => (l.id === id ? { ...l, label } : l)) };
}

export function setLaneBackground(g: Graph, id: string, background: LaneBackground | undefined): Graph {
  if (!canStyleLane(id) || !g.lanes.some((lane) => lane.id === id && lane.background !== background)) return g;
  return { ...g, lanes: g.lanes.map((lane) => lane.id === id ? { ...lane, background } : lane) };
}

export function setDirection(g: Graph, dir: Direction): Graph {
  const normalize = (value: Direction) => value === 'TB' ? 'TD' : value;
  return normalize(g.dir) === normalize(dir) ? g : { ...g, dir };
}
