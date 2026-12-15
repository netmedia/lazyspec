// Confirm a cancelled canvas patch cannot leak partial pixels into the visible minimap.
import { expect, it, vi } from 'vitest';
import { patchTile } from './tileBand';

it('keeps the previous canvas intact until the changed band is complete', () => {
  const tile = document.createElement('canvas');
  tile.width = 120;
  tile.height = 600;
  const ctx = { save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), clearRect: vi.fn(), drawImage: vi.fn() };
  const getContext = vi.spyOn(tile, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
  let clip: [number, number] | undefined;
  const paint = function* (_buffer: HTMLCanvasElement, top: number, height: number) {
    clip = [top, height];
    yield;
  };
  const draw = () => patchTile(tile, { top: 1000, bottom: 1050 }, .1, 2, 0, paint);
  const cancelled = draw();
  cancelled.next();
  cancelled.return();
  expect(ctx.clearRect).not.toHaveBeenCalled();
  const patch = draw();
  expect(patch.next().done).toBe(false);
  expect(clip).toEqual([95, 15]);
  expect(ctx.drawImage).not.toHaveBeenCalled();
  expect(patch.next().done).toBe(true);
  expect(ctx.clearRect).toHaveBeenLastCalledWith(0, 198, 120, 14);
  expect(ctx.drawImage).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), 0, 8, 120, 14, 0, 198, 120, 14);
  getContext.mockRestore();
});
