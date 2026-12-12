import { describe, expect, it, vi } from 'vitest';
import { colourAlpha, paintTile, type Palette } from './paint';
import type { DocLayout } from './measure';
import { miniScale } from './geometry';

describe('minimap foreground opacity', () => {
  it('reads the alpha of computed colours', () => {
    expect(colourAlpha('rgb(0, 0, 0)')).toBe(1);
    expect(colourAlpha('rgba(0, 0, 0, 0.5)')).toBe(0.5);
    expect(colourAlpha('rgb(0 0 0 / 25%)')).toBe(0.25);
    expect(colourAlpha('color(srgb 0 0 0)')).toBe(1);
  });
});

describe('diagram painting', () => {
  it('paints a neutral placeholder and replaces it with the decoded thumbnail', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const image = new Image();
    const layout: DocLayout = {
      leaves: [], boxes: [], changes: [], inlineChanges: [],
      diagrams: [{ top: 100, left: 0, width: 400, height: 200, kind: 'box', svg }],
      scrollHeight: 1000, bodyLineHeight: 20, bodyCharPx: 10, maxLeafHeight: 0,
    };
    const ctx = { setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), fill: vi.fn(), drawImage: vi.fn() };
    const canvas = { width: 120, height: 100, getContext: () => ctx } as unknown as HTMLCanvasElement;
    const palette = { box: '#888', boxAlpha: .22, alpha: 1 } as Palette;
    const scale = miniScale(20, 10);
    paintTile(canvas, 0, 100, layout, scale, palette, 1, () => ({ aspect: 2, markup: '' }));
    expect(ctx.rect).toHaveBeenCalledWith(6, 10, 40, 20);
    expect(ctx.drawImage).not.toHaveBeenCalled();
    paintTile(canvas, 0, 100, layout, scale, palette, 1, () => ({ aspect: 2, markup: '', image }));
    expect(ctx.drawImage).toHaveBeenCalledWith(image, 6, 10, 40, 20);
  });
});
