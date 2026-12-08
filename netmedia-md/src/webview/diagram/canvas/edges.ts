// Maps Mermaid's rendered links back to the model: a link path (`.edgePaths path.flowchart-link`) and its label (`g.label`)
// carry `data-id="L_<from>_<to>_<n>"` (n counts links between the same pair, in source order). Also adds a wide transparent
// copy of each path as the click / drop hit area. Display only: never edits text.
import type { Graph } from '../model/types';

/** Mermaid's link id of a rendered link element (`L_a_b_0`), from `data-id` or the element id (`…-L_a_b_0`). */
export function edgeDataId(el: Element): string | null {
  return el.getAttribute('data-id') || /(?:^|-)(L_.+_\d+)$/.exec(el.id)?.[1] || el.id || null;
}

/** The GEdge key for a Mermaid link id, or null. Ids with underscores are matched against the graph, not split. */
export function edgeKeyOf(dataId: string, g: Graph): string | null {
  const explicit = g.edges.find((e) => e.id === dataId);
  if (explicit) return explicit.key;
  const m = /(?:^|-)(?:L_)(.+)_(\d+)$/.exec(dataId);
  if (!m) return null;
  const same = g.edges.filter((e) => `${e.from}_${e.to}` === m[1]);
  return same[Number(m[2])]?.key ?? null;
}

/** The link key under an event target (hit path, link path or link label), or null. */
export function edgeAt(target: EventTarget | null): string | null {
  const el = target instanceof Element ? target.closest('[data-md-edge]') : null;
  return el?.getAttribute('data-md-edge') ?? null;
}

const NS = 'http://www.w3.org/2000/svg';

/** Tag every rendered link (path + label) with its GEdge key and add a hit path; returns key → visible path. */
export function bindEdges(root: ParentNode, keyOf: (dataId: string) => string | null, interactive = true): Map<string, SVGPathElement> {
  const out = new Map<string, SVGPathElement>();
  for (const path of root.querySelectorAll<SVGPathElement>('.edgePaths path, path.flowchart-link')) {
    const id = edgeDataId(path);
    const key = id ? keyOf(id) : null;
    if (!key || out.has(key)) continue;
    out.set(key, path);
    if (!interactive) continue;
    path.setAttribute('data-md-edge', key);
    const d = path.getAttribute('d');
    if (!d) continue;
    const hit = document.createElementNS(NS, 'path');
    hit.setAttribute('d', d);
    hit.setAttribute('class', 'md-dg-hit');
    hit.setAttribute('data-md-edge', key);
    path.after(hit);
  }
  if (!interactive) return out;
  for (const label of root.querySelectorAll('.edgeLabel .label[data-id], .edgeLabels .label[data-id]')) {
    const id = edgeDataId(label);
    const key = id ? keyOf(id) : null;
    if (key && out.has(key)) label.setAttribute('data-md-edge', key);
  }
  return out;
}
