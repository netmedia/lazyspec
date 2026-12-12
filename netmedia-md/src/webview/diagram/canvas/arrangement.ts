// Shape bounds drive arrangement and magnetic guides in SVG coordinates.
import { LAYOUT_LIMIT, type Point } from '../model/layout';
import { center, type Bounds } from './routing';

export function enclose(boxes: Iterable<Bounds>): Bounds | undefined {
  let result: Bounds | undefined;
  for (const box of boxes) {
    result = result ? {
      left: Math.min(result.left, box.left), right: Math.max(result.right, box.right),
      top: Math.min(result.top, box.top), bottom: Math.max(result.bottom, box.bottom),
    } : { left: box.left, right: box.right, top: box.top, bottom: box.bottom };
  }
  return result;
}

export type Axis = 'x' | 'y';
type Anchor = 'start' | 'center' | 'end';
export interface Arrangement { axis: Axis; align?: Anchor }

const sides = { x: ['left', 'right'], y: ['top', 'bottom'] } as const;
const anchors = (box: Bounds, axis: Axis) => {
  const [start, end] = sides[axis];
  return [box[start], center(box)[axis], box[end]];
};

export function arrange(bounds: ReadonlyMap<string, Bounds>, ids: ReadonlySet<string>, { axis, align }: Arrangement) {
  const entries = [...bounds].filter(([id]) => ids.has(id));
  const overall = enclose(entries.map(([, box]) => box));
  if (!overall || entries.length < (align ? 2 : 3)) return null;
  const [start, end] = sides[axis];
  const positions = new Map([...bounds].map(([id, box]) => [id, center(box)]));
  const set = (id: string, value: number) => { positions.get(id)![axis] = Math.max(-LAYOUT_LIMIT, Math.min(LAYOUT_LIMIT, value)); };
  if (align) {
    const index = { start: 0, center: 1, end: 2 }[align];
    const target = anchors(overall, axis)[index];
    for (const [id, box] of entries) set(id, center(box)[axis] + target - anchors(box, axis)[index]);
  } else {
    entries.sort((a, b) => center(a[1])[axis] - center(b[1])[axis]);
    const first = entries[0][1], last = entries[entries.length - 1][1];
    const width = (box: Bounds) => box[end] - box[start];
    const gap = (last[end] - first[start] - entries.reduce((sum, [, box]) => sum + width(box), 0)) / (entries.length - 1);
    const stride = (center(last)[axis] - center(first)[axis]) / (entries.length - 1);
    let offset = first[end] + gap;
    entries.slice(1, -1).forEach(([id, box], i) => {
      set(id, gap >= 0 ? offset + width(box) / 2 : center(first)[axis] + (i + 1) * stride);
      offset += width(box) + gap;
    });
  }
  return entries.some(([id, box]) => Math.abs(positions.get(id)![axis] - center(box)[axis]) >= 0.1) ? positions : null;
}

export interface Guide { axis: Axis; at: number; from: number; to: number }

export function snap(moving: Bounds, others: readonly Bounds[], delta: Point, tolerance: Point) {
  const guides: Guide[] = [];
  const shift = { ...delta };
  for (const axis of ['x', 'y'] as const) {
    const cross = axis === 'x' ? 'y' : 'x';
    const [start, end] = sides[cross];
    let closest = tolerance[axis];
    let guide: Guide | undefined;
    for (const box of others) {
      // Avoid snapping to an unrelated node far away on the other axis.
      const from = moving[start] + delta[cross], to = moving[end] + delta[cross];
      if (Math.max(box[start] - to, from - box[end]) > tolerance[cross] * 24) continue;
      for (const target of anchors(box, axis)) {
        for (const value of anchors(moving, axis)) {
          const correction = target - value - delta[axis];
          if (Math.abs(correction) >= closest) continue;
          closest = Math.abs(correction);
          shift[axis] = delta[axis] + correction;
          guide = { axis, at: target, from: Math.min(from, box[start]), to: Math.max(to, box[end]) };
        }
      }
    }
    if (guide) guides.push(guide);
  }
  return { delta: shift, guides };
}
