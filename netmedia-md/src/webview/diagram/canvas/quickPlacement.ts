// Directional quick-add destinations and their temporary, view-only outline.
import { LAYOUT_LIMIT, type Point } from '../model/layout';
import type { DiagramGeometry } from './geometry';
import { center, type Bounds } from './routing';
import type { CanvasView } from './view';

const directions: [string, string, Point][] = [
  ['Above', '↑', { x: 0, y: -1 }],
  ['Right', '→', { x: 1, y: 0 }],
  ['Below', '↓', { x: 0, y: 1 }],
  ['Left', '←', { x: -1, y: 0 }],
];
const WIDTH = 112, HEIGHT = 52, GAP = 36;

function destination(geometry: DiagramGeometry, box: Bounds, direction: Point): Point | undefined {
  const origin = center(box);
  const horizontal = direction.x !== 0;
  const sign = horizontal ? direction.x : direction.y;
  const primary = horizontal ? origin.x : origin.y;
  const cross = horizontal ? origin.y : origin.x;
  const half = (horizontal ? WIDTH : HEIGHT) / 2;
  const crossHalf = (horizontal ? HEIGHT : WIDTH) / 2 + 8;
  const extent = horizontal ? box.right - origin.x : box.bottom - origin.y;
  let distance = extent + half + GAP;
  const intervals = [...geometry.nodeBounds().values()].flatMap(box => {
    const [crossStart, crossEnd] = horizontal ? [box.top, box.bottom] : [box.left, box.right];
    if (cross + crossHalf <= crossStart || cross - crossHalf >= crossEnd) return [];
    const [start, end] = horizontal ? [box.left, box.right] : [box.top, box.bottom];
    const a = (start - primary) * sign, b = (end - primary) * sign;
    return [{ start: Math.min(a, b) - half - 8, end: Math.max(a, b) + half + 8 }];
  }).sort((a, b) => a.start - b.start);
  for (const interval of intervals) {
    if (distance <= interval.start) break;
    if (distance < interval.end) distance = interval.end;
  }
  const x = origin.x + direction.x * distance, y = origin.y + direction.y * distance;
  if (Math.max(Math.abs(x), Math.abs(y)) <= LAYOUT_LIMIT) return { x, y };
}

export function quickPlacement(canvas: CanvasView, id: string, add: (point: Point) => void) {
  const geometry = canvas.geometry;
  const box = geometry?.nodeBounds().get(id);
  if (!geometry?.movable || !box) return;
  const row = document.createElement('div');
  row.className = 'md-dg-place-actions';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', 'Place a connected process');
  const label = document.createElement('div');
  label.className = 'md-dg-place-label';
  label.textContent = 'Place a process';
  row.append(label);
  const ghost = document.createElement('div');
  ghost.className = 'md-dg-place-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  const clear = () => ghost.remove();
  for (const [name, icon, vector] of directions) {
    const target = destination(geometry, box, vector);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'md-dg-btn';
    button.textContent = icon;
    button.title = `Add process ${name.toLowerCase()}`;
    button.setAttribute('aria-label', button.title);
    button.disabled = !target;
    if (target) {
      const show = () => {
        const a = geometry.client({ x: target.x - WIDTH / 2, y: target.y - HEIGHT / 2 });
        const b = geometry.client({ x: target.x + WIDTH / 2, y: target.y + HEIGHT / 2 });
        if (!a || !b) return;
        const stage = canvas.stage.getBoundingClientRect();
        Object.assign(ghost.style, {
          left: `${a.x - stage.left}px`, top: `${a.y - stage.top}px`,
          width: `${b.x - a.x}px`, height: `${b.y - a.y}px`,
        });
        canvas.handles.append(ghost);
      };
      button.addEventListener('pointerenter', show);
      button.addEventListener('pointerleave', () => { if (document.activeElement !== button) clear(); });
      button.addEventListener('focus', show);
      button.addEventListener('blur', clear);
      button.addEventListener('click', () => add(target));
    }
    row.append(button);
  }
  return { row, clear };
}
