// Gentle checks for a flowchart, shown one at a time as a dismissible card: an endless loop (steps that only lead back into
// themselves) and a decision with a single way out. Findings, never errors: the diagram stays valid Mermaid either way.
// Unconnected steps are not flagged (user, 2026-11-25): a dropped free step is normal while drawing. Pure, no DOM.
import { isDecision } from '../shapes/catalog';
import type { Graph } from '../model/types';

export interface Issue {
  /** Stable for one graph shape, so a dismissed issue stays dismissed while the user keeps editing. */
  key: string;
  kind: 'loop' | 'branch';
  title: string;
  detail: string;
  /** Steps to select when the user asks to see it. */
  ids: string[];
}

const name = (g: Graph, id: string) => (g.nodes.find((n) => n.id === id)?.label ?? id).replace(/<br\s*\/?>/g, ' ');

/** Strongly connected components (Tarjan), each as a list of node ids. */
function components(g: Graph): string[][] {
  const ids = g.nodes.map((n) => n.id);
  const next = new Map(ids.map((id) => [id, g.edges.filter((e) => e.from === id).map((e) => e.to)]));
  let index = 0;
  const idx = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), stack: string[] = [], out: string[][] = [];
  const visit = (v: string) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    for (const w of next.get(v) ?? []) {
      if (!idx.has(w)) { if (!next.has(w)) continue; visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const c: string[] = [];
      let w: string;
      do { w = stack.pop()!; on.delete(w); c.push(w); } while (w !== v);
      out.push(c);
    }
  };
  for (const id of ids) if (!idx.has(id)) visit(id);
  return out;
}

export function findIssues(g: Graph): Issue[] {
  const issues: Issue[] = [];
  for (const c of components(g)) {
    const inside = new Set(c);
    const cyclic = c.length > 1 || g.edges.some((e) => e.from === c[0] && e.to === c[0]);
    if (!cyclic || g.edges.some((e) => inside.has(e.from) && !inside.has(e.to))) continue;
    const ids = c.slice().reverse();
    const path = ids.map((id) => name(g, id)).join(' → ');
    issues.push({ key: `loop:${[...c].sort().join(',')}`, kind: 'loop', ids, title: 'Endless loop',
      detail: `${path} never leads anywhere else. Add a way out, e.g. after a number of tries.` });
  }
  for (const n of g.nodes) {
    if (!isDecision(n.shape)) continue;
    const ways = g.edges.filter((e) => e.from === n.id).length;
    if (ways === 1) issues.push({ key: `branch:${n.id}`, kind: 'branch', ids: [n.id], title: 'One-way decision',
      detail: `${name(g, n.id)} has only one way out. Add the other answer, or make it a step.` });
  }
  return issues;
}
