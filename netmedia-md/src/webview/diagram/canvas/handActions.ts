// The editorial canvas's hand layout as the editor uses it: the gesture side (HandActions: handles, ghosts, commit) and the text side
// (reset, prune after an edit, is there any). Everything reads and writes the `%% md-layout` lines of the fence through the contract
// (shared/diagramContract.ts); nothing else stores a hand layout for an editorial drawing.
// Depends: handLayout.ts, gestures.ts (HandActions), shared/diagramContract.ts · Exports: createHandActions(), hasHandLayout(), clearHandLayout(), clearRoute(), pruneHandLayout()
import { emptyOverrides, readOverrides, writeOverrides } from '../../../shared/diagramContract';
import type { HandActions } from './gestures';
import { applyChange, ghosts, handScene, type HandChange } from './handLayout';

export function createHandActions(text: () => string, commit: (next: string) => void): HandActions {
  const plan = (change: HandChange) => {
    const source = text(), hs = handScene(source);
    return hs ? { hs, next: writeOverrides(source, applyChange(readOverrides(source), hs, change)) } : null;
  };
  return {
    corners: (edge) => {
      const source = text(), hs = handScene(source), points = readOverrides(source).route.get(edge.from + '>' + edge.to);
      return hs && points ? points.map(([x, y]) => ({ x: x - hs.scene.originX, y: y - hs.scene.originY })) : [];
    },
    preview: (change) => {
      const p = plan(change), after = p && handScene(p.next);
      return p && after ? ghosts(p.hs, after) : null;
    },
    commit: (change) => {
      const p = plan(change);
      if (p && p.next !== text()) commit(p.next);
    },
  };
}

const size = (o: ReturnType<typeof readOverrides>) => o.side.size + o.gap.size + o.move.size + o.route.size;

/** Does the chart carry any hand layout line that reads? */
export const hasHandLayout = (source: string): boolean => size(readOverrides(source)) > 0;

/** The chart without its hand layout (every `%% md-layout` line removed). */
export const clearHandLayout = (source: string): string => writeOverrides(source, emptyOverrides());

/** The chart without the route of one link (it runs its automatic path again). */
export function clearRoute(source: string, from: string, to: string): string {
  const o = readOverrides(source);
  o.route.delete(from + '>' + to);
  return writeOverrides(source, o);
}

/** The chart without hand layout lines that name a node or link that no longer exists (after a delete or an inserted step). */
export function pruneHandLayout(source: string, nodes: ReadonlySet<string>, links: ReadonlySet<string>): string {
  const o = readOverrides(source), before = size(o);
  if (!before) return source;
  for (const id of [...o.side.keys()]) if (!nodes.has(id)) o.side.delete(id);
  for (const id of [...o.move.keys()]) if (!nodes.has(id)) o.move.delete(id);
  for (const key of [...o.gap.keys()]) if (!links.has(key)) o.gap.delete(key);
  for (const key of [...o.route.keys()]) if (!links.has(key)) o.route.delete(key);
  return size(o) === before ? source : writeOverrides(source, o);
}
