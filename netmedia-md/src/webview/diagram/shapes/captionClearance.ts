// Clip connectors behind group captions while preserving their routes, markers and hit targets elsewhere.
import { LAYOUT_LIMIT } from '../model/layout';

const NS = 'http://www.w3.org/2000/svg';
const PAD = 3;

function cutout(label: SVGGElement, toLayer: DOMMatrix): DOMRect | undefined {
  const matrix = label.getCTM();
  const box = label.getBBox();
  if (!matrix || !box.width || !box.height) return;
  const t = toLayer.multiply(matrix);
  const left = box.x - PAD, right = box.x + box.width + PAD;
  const top = box.y - PAD, bottom = box.y + box.height + PAD;
  const corners = [
    new DOMPoint(left, top), new DOMPoint(right, top),
    new DOMPoint(left, bottom), new DOMPoint(right, bottom),
  ].map((p) => p.matrixTransform(t));
  const x = corners.map((p) => p.x), y = corners.map((p) => p.y);
  if (![...x, ...y].every(Number.isFinite)) return;
  const minX = Math.min(...x), minY = Math.min(...y);
  return new DOMRect(minX, minY, Math.max(...x) - minX, Math.max(...y) - minY);
}

function unionOverlaps(boxes: DOMRect[]): DOMRect[] {
  const result: DOMRect[] = [];
  for (let box of boxes) {
    for (let i = 0; i < result.length;) {
      const a = result[i];
      if (box.left >= a.right || box.right <= a.left || box.top >= a.bottom || box.bottom <= a.top) { i++; continue; }
      const x = Math.min(a.left, box.left), y = Math.min(a.top, box.top);
      box = new DOMRect(x, y, Math.max(a.right, box.right) - x, Math.max(a.bottom, box.bottom) - y);
      result.splice(i, 1);
      i = 0;
    }
    result.push(box);
  }
  return result;
}

const rectPath = ({ x, y, width, height }: DOMRect) => `M${x},${y}h${width}v${height}h${-width}Z`;

export function clearCaptionCrossings(svg: SVGSVGElement, labels: SVGGElement[], update = false): boolean {
  if (!labels.length) return false;
  let defs = svg.querySelector(':scope > defs');
  let index = 0;
  for (const layer of svg.querySelectorAll<SVGGElement>('g.edgePaths')) {
    const origin = layer.getCTM();
    const id = `${svg.id}-caption-clearance-${++index}`;
    const existing = layer.getAttribute('clip-path');
    if (!origin || !layer.querySelector('path') || (existing && existing !== `url(#${id})`)) continue;
    const active = existing && [...(defs?.children ?? [])].find(child => child.id === id)?.firstElementChild;
    if (update && !active) continue;
    const inverse = origin.inverse();
    const boxes = labels.flatMap((label) => cutout(label, inverse) ?? []);
    if (!boxes.length) continue;
    if (active) {
      const outer = active.getAttribute('d')?.split('Z', 1)[0];
      if (outer) active.setAttribute('d', [outer + 'Z', ...unionOverlaps(boxes).map(rectPath)].join(''));
      continue;
    }
    defs ??= svg.insertBefore(document.createElementNS(NS, 'defs'), svg.firstChild);
    const bounds = layer.getBBox();
    const margin = LAYOUT_LIMIT * 2; // dragged nodes and bends can move well past Mermaid's initial bounds
    const outer = new DOMRect(bounds.x - margin, bounds.y - margin, bounds.width + 2 * margin, bounds.height + 2 * margin);
    const clip = document.createElementNS(NS, 'clipPath');
    clip.id = id;
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('clip-rule', 'evenodd');
    path.setAttribute('fill-rule', 'evenodd');
    path.setAttribute('d', [outer, ...unionOverlaps(boxes)].map(rectPath).join(''));
    clip.append(path);
    defs.append(clip);
    layer.setAttribute('clip-path', `url(#${clip.id})`);
  }
  return index > 0;
}
