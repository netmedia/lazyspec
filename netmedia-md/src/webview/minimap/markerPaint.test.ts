// Landmark paint geometry keeps the strip gutters distinct and crops lens overlays independently.
import { expect, it, vi } from 'vitest';
import { paintLensMarkers, paintStripMarkers, sameStripMarkers, type MarkerPalette } from './markerPaint';
import type { Marker } from './measureMarkers';

const marks: Marker[] = [
  { kind: 'find', top: 95, left: 20, width: 10, height: 5 },
  { kind: 'current', top: 150, left: 20, width: 20, height: 14 },
  { kind: 'note', top: 180, left: 40, width: 20, height: 14 },
  { kind: 'broken', top: 180, left: 60, width: 20, height: 14 },
];
const palette = {
  selection: 'blue', caret: 'white', find: 'orange', current: 'gold', findEdge: 'orange', currentEdge: 'gold',
  findTick: 'orange', currentTick: 'gold', ghost: 'purple', broken: 'red', bookmark: 'cyan', paper: 'black',
} satisfies MarkerPalette;

function layer() {
  const ctx = {
    setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), fill: vi.fn(),
    stroke: vi.fn(), fillRect: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), arc: vi.fn(),
  };
  const canvas = { width: 112, height: 100, getContext: () => ctx } as unknown as HTMLCanvasElement;
  return { canvas, ctx };
}

it('batches stronger active find hits and puts notes and missing targets in their own lanes', () => {
  const { canvas, ctx } = layer();
  paintStripMarkers(canvas, marks, 0.1, palette, 1);
  expect(ctx.rect.mock.calls.map(([x, y, w, h]) => [x, Math.round(y * 10) / 10, w, h])).toEqual([[4, 9, 4, 1.5], [4, 14.2, 6, 3]]);
  expect(ctx.arc.mock.calls.map(([x, y]) => [x, y])).toEqual([[101.5, 18.7], [106, 18.7]]);
  expect(sameStripMarkers(marks, marks.map(mark => ({ ...mark, left: 100 })))).toBe(true);
  expect(sameStripMarkers(marks, marks.slice(1))).toBe(false);
});

it('draws a distinct bookmark ribbon on the strip and includes it only inside the lens crop', () => {
  const { canvas, ctx } = layer();
  const bookmark: Marker = { kind: 'bookmark', top: 180, left: 10, width: 0, height: 20 };
  paintStripMarkers(canvas, [bookmark], .1, palette, 1);
  expect(ctx.moveTo).toHaveBeenLastCalledWith(94, 16.5);
  expect(ctx.closePath).toHaveBeenCalledTimes(1);
  paintLensMarkers(canvas, [bookmark], 20, { ranges: [] }, 10, { x: .5, y: .2, inset: 3 }, 200, palette, 1);
  expect(ctx.moveTo).toHaveBeenLastCalledWith(2, 34.5);
  paintLensMarkers(canvas, [bookmark], 20, { ranges: [] }, 100, { x: .5, y: .2, inset: 3 }, 200, palette, 1);
  expect(ctx.closePath).toHaveBeenCalledTimes(2);
});

it('projects find, selection and the caret at their document positions inside the crop', () => {
  const { canvas, ctx } = layer();
  const caret = { top: 153, left: 40, width: 0, height: 14 };
  paintLensMarkers(canvas, marks, 14, { caret, ranges: [{ ...caret, left: 20, width: 20 }] },
    24, { x: 0.5, y: 0.2, inset: 3 }, 200, palette, 1);
  expect(ctx.setTransform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, -24);
  expect(ctx.rect.mock.calls[0].slice(0, 3)).toEqual([13, 30, 10]);
  expect(ctx.rect.mock.calls[0][3]).toBeCloseTo(2.8);
  expect(ctx.rect.mock.calls[1][0]).toBe(13);
  expect(ctx.fillRect).toHaveBeenCalledWith(23, 28.5, 1.5, 7);
  expect(ctx.arc).toHaveBeenCalledTimes(2);
});
