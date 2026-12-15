// Paint editor landmarks in their own strip gutters and on the cropped lens overlay.
import { isAnnotationMarker } from '../bookmarks/annotationMarker';
import { firstFrom, type Bounds, type MiniScale } from './geometry';
import type { Marker, MarkerKind, SelectionMarkers } from './measureMarkers';

export type MarkerPalette = Record<'selection' | 'caret' | 'find' | 'current' | 'findEdge' |
  'currentEdge' | 'findTick' | 'currentTick' | 'broken' | 'bookmark' | 'paper', string>;

const STRIP_KINDS = ['find', 'current', 'broken'] as const;
const annotationColour = (mark: Marker) => isAnnotationMarker(mark) ? mark.color : '';

/** Strip geometry is independent of the marker's horizontal position on the page. */
export function sameStripMarkers(previous: Marker[], next: Marker[]): boolean {
  return previous.length === next.length && previous.every((a, i) => {
    const b = next[i];
    return a.kind === b.kind && a.top === b.top && a.height === b.height &&
      (a.kind !== 'bookmark' || annotationColour(a) === annotationColour(b));
  });
}

function reset(canvas: HTMLCanvasElement, dpr: number, top = 0) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(dpr, 0, 0, dpr, 0, -top * dpr);
  return ctx;
}

const centre = (bounds: Bounds) => bounds.top + bounds.height / 2;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(n, max));

export function paintStripMarkers(canvas: HTMLCanvasElement, markers: Marker[], scaleY: number, p: MarkerPalette, dpr: number) {
  const ctx = reset(canvas, dpr);
  if (!ctx) return;
  const width = canvas.width / dpr, height = canvas.height / dpr;
  for (const kind of STRIP_KINDS) {
    ctx.fillStyle = kind === 'find' ? p.findTick : kind === 'current' ? p.currentTick : p[kind];
    ctx.globalAlpha = kind === 'find' ? 0.75 : 1;
    ctx.beginPath();
    for (const mark of markers) {
      if (mark.kind !== kind) continue;
      if (kind === 'find' || kind === 'current') {
        const h = Math.min(height, Math.max(kind === 'current' ? 3 : 1.5, mark.height * scaleY));
        const y = clamp(centre(mark) * scaleY - h / 2, 0, height - h);
        ctx.rect(4, y, kind === 'current' ? 6 : 4, h);
      } else {
        const x = width - 6;
        const radius = 1.5;
        const y = clamp(centre(mark) * scaleY, radius, height - radius);
        ctx.moveTo(x + radius, y);
        ctx.arc(x, y, radius, 0, Math.PI * 2);
      }
    }
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const ribbons = new Map<string, Marker[]>();
  for (const mark of markers) {
    if (mark.kind !== 'bookmark') continue;
    const colour = annotationColour(mark) || p.bookmark;
    const batch = ribbons.get(colour);
    if (batch) batch.push(mark);
    else ribbons.set(colour, [mark]);
  }
  for (const [colour, batch] of ribbons) {
    ctx.fillStyle = colour;
    ctx.beginPath();
    for (const mark of batch) ribbon(ctx, 1, clamp(centre(mark) * scaleY, 2.5, height - 2.5), 3, 5);
    ctx.fill();
  }
}

function ribbon(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.moveTo(x, y - h / 2);
  ctx.lineTo(x + w, y - h / 2);
  ctx.lineTo(x + w, y + h / 2);
  ctx.lineTo(x + w / 2, y + h / 4);
  ctx.lineTo(x, y + h / 2);
  ctx.closePath();
}

export function paintLensMarkers(
  canvas: HTMLCanvasElement, markers: Marker[], maxMarkerHeight: number, selection: SelectionMarkers,
  top: number, s: MiniScale, columnWidth: number, p: MarkerPalette, dpr: number,
) {
  const ctx = reset(canvas, dpr, top);
  if (!ctx) return;
  const width = canvas.width / dpr, bottom = top + canvas.height / dpr;
  const right = Math.min(width, s.inset + columnWidth * s.x);
  const x = (n: number) => s.inset + n * s.x;
  const rect = (bounds: Bounds) => {
    const left = Math.max(s.inset, x(bounds.left));
    const w = Math.min(right, x(bounds.left + bounds.width)) - left;
    if (w > 0) ctx.rect(left, bounds.top * s.y, Math.max(1 / dpr, w), Math.max(1 / dpr, bounds.height * s.y));
  };
  const bleed = 4;
  const from = (top - bleed) / s.y, to = (bottom + bleed) / s.y;
  const visible: Record<MarkerKind, Marker[]> = { find: [], current: [], broken: [], bookmark: [] };
  for (let i = firstFrom(markers, from - maxMarkerHeight); i < markers.length && markers[i].top < to; i++) {
    const mark = markers[i];
    if (mark.top + mark.height > from) visible[mark.kind].push(mark);
  }
  for (const kind of ['find', 'current'] as const) {
    ctx.fillStyle = p[kind];
    ctx.strokeStyle = kind === 'current' ? p.currentEdge : p.findEdge;
    ctx.lineWidth = kind === 'current' ? 1 : 1 / dpr;
    ctx.globalAlpha = kind === 'current' ? 1 : 0.75;
    ctx.beginPath();
    for (const mark of visible[kind]) rect(mark);
    ctx.fill();
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.fillStyle = p.selection;
  ctx.beginPath();
  for (const range of selection.ranges) if (range.top < to && range.top + range.height > from) rect(range);
  ctx.fill();
  const caret = selection.caret;
  if (caret && caret.top < to && caret.top + caret.height > from) {
    ctx.fillStyle = p.caret;
    const left = clamp(x(caret.left), s.inset, right - 1);
    const h = Math.max(7, caret.height * s.y);
    ctx.fillRect(left, centre(caret) * s.y - h / 2, 1.5, h);
  }
  ctx.fillStyle = p.broken;
  ctx.strokeStyle = p.paper;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const radius = 2.5;
  for (const mark of visible.broken) {
    const left = clamp(x(mark.left), radius + 1, width - radius - 1);
    const y = centre(mark) * s.y;
    ctx.moveTo(left + radius, y);
    ctx.arc(left, y, radius, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.stroke();
  let lastLabel = -Infinity;
  for (const mark of visible.bookmark) {
    const annotation = isAnnotationMarker(mark) ? mark : undefined;
    const left = Math.max(1, x(mark.left) - 6);
    const y = centre(mark) * s.y;
    const colour = annotation?.color || p.bookmark;
    ctx.fillStyle = colour;
    ctx.beginPath();
    ribbon(ctx, left, y, 5, 7);
    ctx.fill();
    ctx.stroke();
    if (!annotation?.label || y < lastLabel + 11) continue;
    lastLabel = y;
    const labelX = Math.min(left + 8, Math.max(1, width - 80));
    const maxWidth = Math.max(1, width - labelX - 2);
    ctx.font = '10px sans-serif';
    const textWidth = Math.min(ctx.measureText(annotation.label).width, maxWidth);
    ctx.fillStyle = p.paper;
    ctx.fillRect(labelX - 1, y - 6, textWidth + 2, 12);
    ctx.fillStyle = colour;
    ctx.textBaseline = 'middle';
    ctx.fillText(annotation.label, labelX, y, maxWidth);
  }
}
