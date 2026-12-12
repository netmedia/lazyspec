// Subgraph membership for grouping selected steps and moving an existing group.
import { addLane } from './ops';
import type { Graph } from './types';

function ancestors(graph: Graph, lane: string | null): (string | null)[] {
  const result: (string | null)[] = [];
  while (lane) {
    result.push(lane);
    lane = graph.lanes.find(item => item.id === lane)?.parent ?? null;
  }
  return [...result, null];
}

export function renderedGroupId(graph: Graph, id: string): string | undefined {
  if (graph.lanes.some(lane => lane.id === id)) return id;
  let match: string | undefined;
  for (const lane of graph.lanes) {
    if (id.endsWith('-' + lane.id) && lane.id.length > (match?.length ?? 0)) match = lane.id;
  }
  return match;
}

export function groupMembers(graph: Graph, group: string): string[] {
  return graph.nodes.filter(node => ancestors(graph, node.lane).includes(group)).map(node => node.id);
}

export function groupSelection(graph: Graph, ids: ReadonlySet<string>, label: string): Graph {
  const selected = graph.nodes.filter(node => ids.has(node.id));
  if (selected.length < 2 || !label.trim()) return graph;
  const chains = selected.map(node => ancestors(graph, node.lane));
  const parent = chains[0].find(lane => chains.every(chain => chain.includes(lane))) ?? null;
  const added = addLane(graph, label.trim(), parent);
  const lane = added.select;
  return lane ? { ...added.graph, nodes: graph.nodes.map(node => ids.has(node.id) ? { ...node, lane } : node) } : graph;
}
