import { describe, expect, it } from 'vitest';
import { colourAlpha } from './paint';

describe('minimap foreground opacity', () => {
  it('reads the alpha of computed colours', () => {
    expect(colourAlpha('rgb(0, 0, 0)')).toBe(1);
    expect(colourAlpha('rgba(0, 0, 0, 0.5)')).toBe(0.5);
    expect(colourAlpha('rgb(0 0 0 / 25%)')).toBe(0.25);
    expect(colourAlpha('color(srgb 0 0 0)')).toBe(1);
  });
});
