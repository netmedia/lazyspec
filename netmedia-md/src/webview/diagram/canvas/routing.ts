// Orthogonal connector routing around shape bounds. Coordinates are in SVG units, independent of zoom.
import type { Point } from '../model/layout';

export interface Bounds { left: number; top: number; right: number; bottom: number }

const GAP = 14;
const distance = (a: Point, b: Point) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

export function center(b: Bounds): Point {
  return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
}

const pad = (b: Bounds, n: number): Bounds => ({
  left: b.left - n, top: b.top - n, right: b.right + n, bottom: b.bottom + n,
});

function ports(b: Bounds): [Point, Point][] {
  const c = center(b);
  return [
    [{ x: c.x, y: b.top }, { x: c.x, y: b.top - GAP }],
    [{ x: b.right, y: c.y }, { x: b.right + GAP, y: c.y }],
    [{ x: c.x, y: b.bottom }, { x: c.x, y: b.bottom + GAP }],
    [{ x: b.left, y: c.y }, { x: b.left - GAP, y: c.y }],
  ];
}

export function attachment(b: Bounds, to: Point): Point {
  const c = center(b);
  const dx = to.x - c.x;
  const dy = to.y - c.y;
  const t = Math.min((b.right - c.x) / Math.abs(dx), (b.bottom - c.y) / Math.abs(dy));
  return Number.isFinite(t) ? { x: c.x + dx * t, y: c.y + dy * t } : ports(b)[1][0];
}

function crosses(a: Point, b: Point, rect: Bounds): boolean {
  // Open rectangle so segments can follow the routing gutter along its boundary.
  let enter = 0;
  let exit = 1;
  for (const [p, q, min, max] of [[a.x, b.x, rect.left, rect.right], [a.y, b.y, rect.top, rect.bottom]]) {
    if (p === q) {
      if (p <= min || p >= max) return false;
      continue;
    }
    const low = (min - p) / (q - p);
    const high = (max - p) / (q - p);
    enter = Math.max(enter, Math.min(low, high));
    exit = Math.min(exit, Math.max(low, high));
  }
  return enter < exit;
}

export function route(from: Bounds, to: Bounds, obstacles: Bounds[], bend?: Point, elbows = false): Point[] {
  if (bend) return [attachment(from, bend), bend, attachment(to, bend)];
  if (from === to) {
    const [a, ap] = ports(from)[1];
    const [b, bp] = ports(to)[0];
    return [a, ap, { x: ap.x, y: bp.y }, bp, b];
  }
  const boxes = obstacles.map((box) => pad(box, GAP / 2));
  const p = attachment(from, center(to));
  const q = attachment(to, center(from));
  if (!elbows && !boxes.some((box) => crosses(p, q, box))) return [p, q];

  const region = pad({
    left: Math.min(from.left, to.left), top: Math.min(from.top, to.top),
    right: Math.max(from.right, to.right), bottom: Math.max(from.bottom, to.bottom),
  }, GAP * 4);
  const nearby = boxes.filter((r) => r.left < region.right && r.right > region.left && r.top < region.bottom && r.bottom > region.top);
  const walls = [...nearby, pad(from, 1), pad(to, 1)];
  const xs = [...new Set(walls.flatMap((r) => [r.left, r.right]))];
  const ys = [...new Set(walls.flatMap((r) => [r.top, r.bottom]))];
  let best: Point[] = [];
  let bestScore = Infinity;
  const consider = (points: Point[]) => {
    const shape = points.filter((point, i) => !i || distance(point, points[i - 1]));
    let score = shape.length * 8;
    for (let i = 1; i < shape.length; i++) {
      const a = shape[i - 1];
      const b = shape[i];
      score += distance(a, b);
      const middle = i > 1 && i < shape.length - 1;
      for (const wall of middle ? walls : nearby) if (crosses(a, b, wall)) score += 1_000_000;
      if (score >= bestScore) return;
    }
    best = shape;
    bestScore = score;
  };
  for (const [start, a] of ports(from)) {
    for (const [end, b] of ports(to)) {
      consider([start, a, { x: a.x, y: b.y }, b, end]);
      consider([start, a, { x: b.x, y: a.y }, b, end]);
      for (const x of [(a.x + b.x) / 2, ...xs]) {
        consider([start, a, { x, y: a.y }, { x, y: b.y }, b, end]);
      }
      for (const y of [(a.y + b.y) / 2, ...ys]) {
        consider([start, a, { x: a.x, y }, { x: b.x, y }, b, end]);
      }
    }
  }
  return best;
}


/** Remove surplus room between occupied bands. Shape widths and heights stay constant. */
export function compactAxis(
  spans: [number, number][], gap: number, labels: { start: number; end: number; size: number }[],
): (value: number) => number {
  spans.sort((a, b) => a[0] - b[0]);
  const cuts: { start: number; end: number; removed: number }[] = [];
  let end = -Infinity;
  for (const [low, high] of spans) {
    if (low > end && Number.isFinite(end)) {
      let room = gap;
      for (const label of labels) {
        if (label.start <= end && label.end >= low) room = Math.max(room, label.size + 16);
      }
      const removed = low - end - room;
      if (removed > 0) cuts.push({ start: end, end: low, removed });
    }
    end = Math.max(end, high);
  }
  return (value) => {
    let result = value;
    for (const cut of cuts) {
      if (value <= cut.start) break;
      result -= cut.removed * Math.min(1, (value - cut.start) / (cut.end - cut.start));
    }
    return result;
  };
}
