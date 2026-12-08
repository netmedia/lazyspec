// Apply the hand layout of a fence (side, gap, move) to a placed top-down flowchart. A port of flow-adjust.php (Guide renderer r5); the rules
// are the contract in shared/diagramContract.ts ("Hand layout overrides"). Order: side before the exits are placed, then gap, then move,
// then routing (flowRoute.ts). Article image only. Depends: flowTypes.ts, flowSize.ts (Spine), shared/diagramContract.ts
// Exports: adjustSides(), adjust(), knownRoutes()
import { FLOW, type Overrides } from '../../shared/diagramContract';
import type { FlowItem, FlowLink } from './flowTypes';
import type { Spine } from './flowSize';

/** `side`: a spine exit goes to the named side of its decision. */
export function adjustSides(spine: Spine, o: Overrides): void {
  for (const exit of spine.exits) {
    const side = o.side.get(exit.item.id);
    if (side) exit.side = side === 'left' ? -1 : 1;
  }
}

/** One link made longer or shorter (never below FLOW.minLink of space between the outlines). */
function adjustGap(link: FlowLink, px: number, items: FlowItem[], spine: Spine | null): void {
  const { from, to } = link;
  if (link.side !== 0) { // a side exit moves outward
    const room = link.side * (to.cx - from.cx) - (from.w + to.w) / 2;
    to.cx += link.side * Math.max(px, FLOW.minLink - room);
    return;
  }
  const grown = Math.max(px, FLOW.minLink - ((to.cy - to.h / 2) - (from.cy + from.h / 2)));
  if (!spine) { // a fork: every lower row moves down
    for (const item of items) if (item.rank > from.rank) item.cy += grown;
    return;
  }
  const at = spine.path.indexOf(from);
  if (at < 0 || spine.path[at + 1] !== to) return;
  const lower = spine.path.slice(at + 1);
  for (const item of lower) item.cy += grown;
  for (const exit of spine.exits) if (lower.includes(exit.link.from)) exit.item.cy += grown;
}

/** `gap`, then `move`, on the placed items. */
export function adjust(items: FlowItem[], links: FlowLink[], spine: Spine | null, o: Overrides): void {
  for (const [key, px] of o.gap) {
    const [from, to] = key.split('>');
    const link = links.find((l) => l.from.id === from && l.to.id === to);
    if (link) adjustGap(link, px, items, spine);
  }
  for (const [id, { dx, dy }] of o.move) {
    for (const item of items) if (item.id === id) { item.cx += dx; item.cy += dy; }
  }
}

/** The route lines that name a real link, by "from>to". */
export function knownRoutes(links: FlowLink[], o: Overrides): Map<string, [number, number][]> {
  const known = new Set(links.map((l) => l.from.id + '>' + l.to.id));
  return new Map([...o.route].filter(([key]) => known.has(key)));
}
