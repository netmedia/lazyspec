// Maps rendered flowchart labels to their source model and existing edit operations.
import { edgeAt } from './edges';
import { nodeAt, type CanvasView } from './view';
import { renameLane, setEdgeLabel, setLabel } from '../model/ops';
import type { Graph } from '../model/types';
import { renderedGroupId } from '../model/groupSelection';

export type LabelKind = 'node' | 'edge' | 'lane';
export interface LabelTarget { kind: LabelKind; id: string }

function laneId(group: Element, graph: Graph) {
  return renderedGroupId(graph, group.getAttribute('data-id') ?? group.id);
}

export function groupAt(element: EventTarget | null, graph: Graph): string | undefined {
  const group = element instanceof Element && element.closest('.cluster-label')?.closest('g.cluster');
  return group ? laneId(group, graph) : undefined;
}

export function labelTarget(element: EventTarget | null, graph: Graph): LabelTarget | null {
  const node = nodeAt(element, id => graph.nodes.some(entry => entry.id === id));
  if (node) return { kind: 'node', id: node };
  // Selecting an edge can place its bend grip under the second click of a double-click.
  const grip = element instanceof Element && element.closest<HTMLElement>('[data-diagram-grip="bend"]');
  const edge = edgeAt(element) || (grip && grip.dataset.diagramSubject);
  if (edge && graph.edges.some(entry => entry.key === edge)) return { kind: 'edge', id: edge };
  const lane = groupAt(element, graph);
  return lane ? { kind: 'lane', id: lane } : null;
}

export function labelBox(canvas: CanvasView, graph: Graph, { kind, id }: LabelTarget) {
  if (kind === 'node') return canvas.boxOf(id);
  if (kind === 'lane') {
    const group = [...canvas.stage.querySelectorAll('g.cluster')].find(cluster => laneId(cluster, graph) === id);
    return canvas.boxOfElement(group?.querySelector('.cluster-label'));
  }
  const text = [...canvas.stage.querySelectorAll('.edgeLabel [data-md-edge]')].find(label => edgeAt(label) === id);
  const box = canvas.boxOfElement(text);
  if (box?.width) return box;
  const point = canvas.geometry?.edgePoint(id, 0.5);
  const client = point && canvas.geometry?.client(point);
  return client ? canvas.boxOfRect(new DOMRect(client.x, client.y, 0, 0))
    : canvas.boxOfElement([...canvas.stage.querySelectorAll('path.flowchart-link')].find(path => edgeAt(path) === id));
}

export function labelText(graph: Graph, { kind, id }: LabelTarget) {
  if (kind === 'node') return graph.nodes.find(node => node.id === id)?.label;
  if (kind === 'edge') return graph.edges.find(edge => edge.key === id)?.label;
  return graph.lanes.find(lane => lane.id === id)?.label;
}

export function applyLabel(graph: Graph, { kind, id }: LabelTarget, label: string) {
  if (kind === 'node') return setLabel(graph, id, label);
  if (kind === 'edge') return setEdgeLabel(graph, id, label);
  return renameLane(graph, id, label);
}
