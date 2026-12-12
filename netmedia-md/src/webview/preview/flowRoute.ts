// Lines between items: straight drops, forks with rounded bends, side runs, and edge label positions. A port of flow-route.php (Guide
// renderer r5); numbers are rounded to 0.5 px as they are written, so the path text is what the Guide image draws.
// Hand routes (the `route` lines of the contract, and a side exit moved off its decision's row) go through corners: see polyline().
// Depends: flowTypes.ts, flowMetrics.ts, shared/diagramContract.ts · Exports: measureLabels(), route(), polyline()
import { FLOW } from '../../shared/diagramContract';
import { itemTipGap, num, type FlowItem, type FlowLink } from './flowTypes';
import { textWidth } from './flowMetrics';

/** Edge label widths (12px, regular), whole pixels. */
export function measureLabels(links: FlowLink[]): void {
  for (const link of links) link.labelW = link.label === null ? 0 : Math.ceil(textWidth(link.label, FLOW.labelSize));
}

/** A drop from (sx, sy) to (tx, ty) through a horizontal bus at y: a clean T when the line forks, a soft bend at the start when it does not. */
function bend(sx: number, sy: number, tx: number, ty: number, bus: number, softStart: boolean): string {
  if (Math.abs(sx - tx) < 0.5) return 'M' + num(sx) + ',' + num(sy) + 'V' + num(ty);
  const dir = tx > sx ? 1 : -1;
  const r = Math.max(0, Math.min(FLOW.corner, Math.abs(tx - sx) / 2, bus - sy, ty - bus));
  const start = softStart
    ? 'M' + num(sx) + ',' + num(sy) + 'V' + num(bus - r) + 'Q' + num(sx) + ',' + num(bus) + ' ' + num(sx + dir * r) + ',' + num(bus)
    : 'M' + num(sx) + ',' + num(sy) + 'V' + num(bus) + 'H' + num(sx + dir * r);
  return start + 'H' + num(tx - dir * r) + 'Q' + num(tx) + ',' + num(bus) + ' ' + num(tx) + ',' + num(bus + r) + 'V' + num(ty);
}

type Pt = [number, number];

/** Where a hand-routed line meets an item: the middle of the edge the neighbouring corner lies toward, and the outward step (ox, oy). */
function edgePoint(item: FlowItem, x: number, y: number): [number, number, number, number] {
  const dx = x - item.cx, dy = y - item.cy;
  if (Math.abs(dy) * item.w >= Math.abs(dx) * item.h) { const s = dy < 0 ? -1 : 1; return [item.cx, item.cy + s * item.h / 2, 0, s]; }
  const s = dx < 0 ? -1 : 1;
  return [item.cx + s * item.w / 2, item.cy, s, 0];
}

/** One straight piece of a path from a to b: H or V when it is axis-aligned. */
function piece(a: Pt, b: Pt): string {
  return Math.abs(b[1] - a[1]) < 0.01 ? 'H' + num(b[0]) : Math.abs(b[0] - a[0]) < 0.01 ? 'V' + num(b[1]) : 'L' + num(b[0]) + ',' + num(b[1]);
}

const dist = (a: Pt, b: Pt) => Math.sqrt((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2);

/** A line through corners (a `route` of the hand layout, or a side exit moved off its row): source edge, corners, target edge, bends of
 *  radius 8 (less on a short piece), the label at the middle of the longest piece. */
export function polyline(l: FlowLink, corners: Pt[]): void {
  const [sx, sy] = edgePoint(l.from, corners[0][0], corners[0][1]);
  const last = corners[corners.length - 1];
  const [tx, ty, ox, oy] = edgePoint(l.to, last[0], last[1]);
  const tip = l.arrow ? FLOW.tip + itemTipGap(l.to) : 0;
  const p: Pt[] = [[sx, sy]];
  for (const point of [...corners, [tx + ox * tip, ty + oy * tip] as Pt]) {
    const q = p[p.length - 1];
    if (Math.abs(point[0] - q[0]) >= 0.01 || Math.abs(point[1] - q[1]) >= 0.01) p.push(point);
  }
  let d = 'M' + num(p[0][0]) + ',' + num(p[0][1]);
  let prev = p[0], best = -1;
  [l.lx, l.ly] = p[0];
  for (let i = 1; i < p.length; i++) {
    const length = dist(p[i - 1], p[i]);
    if (length > best) { best = length; [l.lx, l.ly] = [(p[i][0] + p[i - 1][0]) / 2, (p[i][1] + p[i - 1][1]) / 2]; }
    if (i === p.length - 1) { d += piece(prev, p[i]); break; }
    const out = dist(p[i], p[i + 1]);
    const r = Math.min(FLOW.corner, length / 2, out / 2);
    const a: Pt = [p[i][0] - (p[i][0] - p[i - 1][0]) / length * r, p[i][1] - (p[i][1] - p[i - 1][1]) / length * r];
    const b: Pt = [p[i][0] + (p[i + 1][0] - p[i][0]) / out * r, p[i][1] + (p[i + 1][1] - p[i][1]) / out * r];
    d += piece(prev, a) + 'Q' + num(p[i][0]) + ',' + num(p[i][1]) + ' ' + num(b[0]) + ',' + num(b[1]);
    prev = b;
  }
  l.d = d;
}

/** Set path d and label position on every link, from the final item positions. `routes` are the hand routes by "from>to". */
export function route(links: FlowLink[], routes: ReadonlyMap<string, Pt[]> = new Map()): void {
  const bus = new Map<FlowLink['from'], number>();
  const count = new Map<FlowLink['from'], number>();
  for (const l of links) {
    count.set(l.from, (count.get(l.from) ?? 0) + 1);
    if (l.side === 0) bus.set(l.from, Math.min(bus.get(l.from) ?? Infinity, l.to.cy - l.to.h / 2));
  }
  for (const l of links) {
    const { from, to } = l;
    const tip = l.arrow ? FLOW.tip + itemTipGap(to) : 0;
    // a hand route, or a side exit moved off its decision's row: through corners instead of the automatic line
    const corners = routes.get(from.id + '>' + to.id) ?? (l.side !== 0 && Math.abs(to.cy - from.cy) > to.h / 2 - 8 ? [[to.cx, from.cy] as Pt] : null);
    if (corners) { polyline(l, corners); continue; }
    if (l.side !== 0) { // a straight run out of the decision's point, at its height
      const x0 = from.cx + l.side * from.w / 2;
      const x1 = to.cx - l.side * to.w / 2 - l.side * tip;
      l.d = 'M' + num(x0) + ',' + num(from.cy) + 'H' + num(x1);
      [l.lx, l.ly] = [(x0 + x1) / 2, from.cy];
      continue;
    }
    const sy = from.cy + from.h / 2;
    const ty = to.cy - to.h / 2;
    const y = (sy + bus.get(from)!) / 2;
    l.d = bend(from.cx, sy, to.cx, ty - tip, y, count.get(from) === 1);
    const span = Math.abs(to.cx - from.cx);
    [l.lx, l.ly] = [from.cx, (sy + ty) / 2];
    if (span >= 1) {
      const onRun = span - 2 * FLOW.corner >= l.labelW + 2 * FLOW.labelPad + 8;
      [l.lx, l.ly] = onRun ? [(from.cx + to.cx) / 2, y] : [to.cx, (y + ty) / 2]; // on the horizontal run, else on the drop into the target
    }
  }
}
