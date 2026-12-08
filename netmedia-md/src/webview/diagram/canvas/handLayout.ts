// Hand layout of the editorial canvas: what a drag, a longer link, a flipped side exit or a bent connector writes into the fence as
// `%% md-layout` lines (shared/diagramContract.ts, read the same way by the preview and the Guide's PHP renderer). Pure: no DOM.
// A gesture becomes a HandChange; applyChange() turns it into new Overrides on top of the current ones, and ghosts() says what the drawing
// would look like, so the canvas can preview it while dragging. Everything snaps to the 0.5 px grid, and a node or corner near its
// automatic place or a neighbour's axis snaps onto it, so a hand edit stays clean and aligned.
// Depends: shared/diagramContract.ts, preview/flow{Input,Scene,SceneGeometry,Types}.ts · Exports: handScene(), applyChange(), ghosts(), snapHalf, HandChange, HandScene
import { FLOW, FLOW_METRICS, isLayoutId, readOverrides, type Overrides } from '../../../shared/diagramContract';
import { flowInputFromSource } from '../../preview/flowInput';
import { layoutFlowchart } from '../../preview/flowScene';
import { pathCorners } from '../../preview/flowSceneGeometry';
import type { FlowLink, FlowScene } from '../../preview/flowTypes';

export interface Pt { x: number; y: number }
/** The chart as drawn now (with the fence's hand layout) and as it would be drawn automatically (to know a side exit's own side). */
export interface HandScene { scene: FlowScene; auto: FlowScene }
export type HandChange =
  | { kind: 'move'; ids: ReadonlySet<string>; delta: Pt }
  | { kind: 'bend'; from: string; to: string; start: Pt; at: Pt }
  | { kind: 'corner'; from: string; to: string; index: number; at: Pt };

export const snapHalf = (n: number) => Math.round(n * 2) / 2;
const MAGNET = 4; // px: a node this close to its automatic place, a corner this close to a neighbour's axis, snaps onto it
const GAP_MAX = 2000;
const LIMIT = 4000; // the contract's |n| <= 4000: a number past it is a line both readers drop
const key = (l: { from: { id: string }; to: { id: string } }) => l.from.id + '>' + l.to.id;
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** The editorial scene of a chart source, or null when the chart is not in the editorial subset. */
export function handScene(source: string): HandScene | null {
  const input = flowInputFromSource(source);
  if (typeof input === 'string') return null;
  // a node the `%% md-layout` lines cannot name (a dot, an accent, over 80 characters) would be edited in the fence but not in the drawing
  if (input.nodes.some((n) => !isLayoutId(n.id))) return null;
  const scene = layoutFlowchart(input, FLOW_METRICS.article, readOverrides(source));
  const auto = layoutFlowchart(input, FLOW_METRICS.article);
  return typeof scene === 'string' || typeof auto === 'string' ? null : { scene, auto };
}

function copy(o: Overrides): Overrides {
  return {
    side: new Map(o.side), gap: new Map(o.gap), move: new Map([...o.move].map(([k, v]) => [k, { ...v }])),
    route: new Map([...o.route].map(([k, v]) => [k, v.map((p) => [...p] as [number, number])])),
  };
}

const find = (hs: HandScene, from: string, to: string) => hs.scene.links.find((l) => l.from.id === from && l.to.id === to);

/** A side exit goes to `side`: its own place there (no move, no gap), and a sibling exit on that side goes to the other. */
function flip(o: Overrides, hs: HandScene, link: FlowLink, side: -1 | 1): void {
  const put = (l: FlowLink, s: -1 | 1) => {
    const own = hs.auto.links.find((a) => a.to.id === l.to.id)?.side;
    if (own === s) o.side.delete(l.to.id); else o.side.set(l.to.id, s < 0 ? 'left' : 'right');
    o.move.delete(l.to.id);
    o.gap.delete(key(l));
  };
  const siblings = hs.scene.links.filter((l) => l.from === link.from && l.side === side && l.to !== link.to);
  put(link, side);
  for (const l of siblings) put(l, side === -1 ? 1 : -1);
}

function move(o: Overrides, hs: HandScene, ids: ReadonlySet<string>, delta: Pt): void {
  const [ddx, ddy] = [snapHalf(delta.x), snapHalf(delta.y)];
  for (const id of ids) {
    const item = hs.scene.items.find((i) => i.id === id);
    if (!item) continue;
    const exit = hs.scene.links.find((l) => l.to === item && l.side !== 0);
    // a side exit dragged past its decision's centre line takes the other side
    if (exit && !ids.has(exit.from.id) && Math.sign(item.cx + ddx - exit.from.cx) === -exit.side) { flip(o, hs, exit, exit.side === 1 ? -1 : 1); continue; }
    const now = o.move.get(id) ?? { dx: 0, dy: 0 };
    let [dx, dy] = [now.dx + ddx, now.dy + ddy];
    if (ids.size === 1) { if (Math.abs(dx) <= MAGNET) dx = 0; if (Math.abs(dy) <= MAGNET) dy = 0; }
    if (dx || dy) o.move.set(id, { dx: clamp(dx, -GAP_MAX, GAP_MAX), dy: clamp(dy, -GAP_MAX, GAP_MAX) }); else o.move.delete(id);
  }
}

/** The room between a link's two outlines, along the link. */
const room = (l: FlowLink) => (l.side !== 0 ? l.side * (l.to.cx - l.from.cx) - (l.from.w + l.to.w) / 2 : l.to.cy - l.to.h / 2 - (l.from.cy + l.from.h / 2));

function lengthen(o: Overrides, l: FlowLink, delta: number): void {
  const now = o.gap.get(key(l)) ?? 0;
  const next = clamp(now + snapHalf(delta), Math.max(-GAP_MAX, now - (room(l) - FLOW.minLink)), GAP_MAX);
  if (next) o.gap.set(key(l), next); else o.gap.delete(key(l));
}

/** Image coordinates (the SVG's user units) to layout coordinates (what the `route` lines are written in). */
const layout = (hs: HandScene, x: number, y: number): [number, number] => [clamp(snapHalf(x + hs.scene.originX), -LIMIT, LIMIT), clamp(snapHalf(y + hs.scene.originY), -LIMIT, LIMIT)];

function bend(o: Overrides, hs: HandScene, c: Extract<HandChange, { kind: 'bend' }>): void {
  const l = find(hs, c.from, c.to);
  if (!l || o.route.has(key(l))) return;
  const [dx, dy] = [c.at.x - c.start.x, c.at.y - c.start.y];
  const { from, to } = l;
  if (l.side !== 0) { lengthen(o, l, dx * l.side); return; }
  const [sy, ty] = [from.cy + from.h / 2, to.cy - to.h / 2];
  if (Math.abs(from.cx - to.cx) < 0.5) {
    if (Math.abs(dy) >= Math.abs(dx)) { lengthen(o, l, dy); return; }
    if (Math.abs(c.at.x - from.cx) < FLOW.corner) return;
    // a straight drop pulled sideways: down, across at x, down, back to the target's axis
    const [y1, y2] = [sy + (ty - sy) * 0.3, sy + (ty - sy) * 0.7];
    o.route.set(key(l), [layout(hs, from.cx, y1), layout(hs, c.at.x, y1), layout(hs, c.at.x, y2), layout(hs, to.cx, y2)]);
    return;
  }
  const y = clamp(c.at.y, sy + FLOW.corner, ty - FLOW.corner - FLOW.tip - FLOW.tipGap);
  o.route.set(key(l), [layout(hs, from.cx, y), layout(hs, to.cx, y)]);
}

function corner(o: Overrides, hs: HandScene, c: Extract<HandChange, { kind: 'corner' }>): void {
  const l = find(hs, c.from, c.to), pts = o.route.get(c.from + '>' + c.to);
  if (!l || !pts?.[c.index]) return;
  const ends = pathCorners(l.d);
  const [s, t] = [layout(hs, ...ends[0]), layout(hs, ...ends[ends.length - 1])];
  const prev = pts[c.index - 1] ?? s, next = pts[c.index + 1] ?? t;
  let [x, y] = layout(hs, c.at.x, c.at.y);
  for (const n of [prev, next]) { if (Math.abs(x - n[0]) <= MAGNET) x = n[0]; if (Math.abs(y - n[1]) <= MAGNET) y = n[1]; }
  const span = Math.hypot(next[0] - prev[0], next[1] - prev[1]);
  const off = span ? Math.abs((next[0] - prev[0]) * (y - prev[1]) - (next[1] - prev[1]) * (x - prev[0])) / span : 0;
  if (off <= 2) pts.splice(c.index, 1); else pts[c.index] = [x, y];
  if (!pts.length) o.route.delete(key(l));
}

/** The overrides after one gesture, on top of `base`. */
export function applyChange(base: Overrides, hs: HandScene, c: HandChange): Overrides {
  const o = copy(base);
  if (c.kind === 'move') move(o, hs, c.ids, c.delta);
  else if (c.kind === 'bend') bend(o, hs, c);
  else corner(o, hs, c);
  return o;
}

/** What `next` changes in the drawing, in the current image coordinates: boxes of the nodes that move and polylines of the links that bend. */
export function ghosts(hs: HandScene, next: HandScene): { boxes: { left: number; top: number; right: number; bottom: number }[]; path: string } {
  const [ox, oy] = [next.scene.originX - hs.scene.originX, next.scene.originY - hs.scene.originY];
  const boxes = next.scene.items.filter((i) => {
    const was = hs.scene.items.find((w) => w.id === i.id);
    return !was || Math.abs(was.cx - (i.cx + ox)) > 0.25 || Math.abs(was.cy - (i.cy + oy)) > 0.25;
  }).map((i) => ({ left: i.cx + ox - i.w / 2, top: i.cy + oy - i.h / 2, right: i.cx + ox + i.w / 2, bottom: i.cy + oy + i.h / 2 }));
  const path = next.scene.links.filter((l) => {
    const was = hs.scene.links.find((w) => key(w) === key(l));
    return !was || pathCorners(was.d).map(([x, y]) => `${x},${y}`).join(' ') !== pathCorners(l.d).map(([x, y]) => `${x + ox},${y + oy}`).join(' ');
  }).map((l) => pathCorners(l.d).map(([x, y], i) => (i ? 'L' : 'M') + (x + ox) + ' ' + (y + oy)).join(' ')).join(' ');
  return { boxes, path };
}
