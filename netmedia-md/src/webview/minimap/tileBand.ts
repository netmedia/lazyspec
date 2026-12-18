// Repaint just the changed ink in an existing fitted minimap tile after stable paragraph edits.
import type { ChangedBand } from './textEdits';
import type { paintRegionSteps } from './paint';

type Render = (canvas: HTMLCanvasElement, top: number, height: number) => ReturnType<typeof paintRegionSteps>;

export function* patchTile(canvas: HTMLCanvasElement, band: ChangedBand, scale: number, dpr: number,
  tileTop: number, paint: Render) {
  // Coordinates are device pixels. Include rounding on both edges of the changed paragraph.
  const y = Math.max(0, Math.floor((band.top * scale - tileTop) * dpr) - 2);
  const end = Math.min(canvas.height, Math.ceil((band.bottom * scale - tileTop) * dpr) + 2);
  if (end <= y) return;

  // Paint overlapping neighbours too (including minimum-height headings, strokes and ribbons).
  // Only the centre is copied, preserving pixels outside the edit and alpha at the crop edges.
  const bleed = Math.ceil(4 * dpr);
  const start = Math.max(0, y - bleed);
  const stop = Math.min(canvas.height, end + bleed);
  const buffer = document.createElement('canvas');
  buffer.width = canvas.width;
  buffer.height = stop - start;
  yield* paint(buffer, tileTop + start / dpr, buffer.height / dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, y, canvas.width, end - y);
  ctx.drawImage(buffer, 0, y - start, canvas.width, end - y, 0, y, canvas.width, end - y);
  ctx.restore();
}
