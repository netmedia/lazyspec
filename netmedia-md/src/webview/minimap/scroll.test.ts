// Minimap scroll mapping tests for slider placement, jumping and tile selection.
import { describe, expect, it } from 'vitest';
import { scrollForPoint, scrollFromDrag, sliderLayout, visibleTiles, type ScrollState } from './scroll';

const state = (over: Partial<ScrollState> = {}): ScrollState => ({ scrollTop: 0, scrollHeight: 4000, viewportHeight: 1000, minimapHeight: 1000, scale: 0.1, ...over });

describe('minimap scroll mapping', () => {
  it('maps 1:1 at the minimap scale while the document fits', () => {
    const l = sliderLayout(state({ scrollTop: 1500 }));
    expect(l).toMatchObject({ sliderTop: 150, sliderHeight: 100, contentTop: 0, ratio: 0.1, maxScroll: 3000 });
    expect(scrollFromDrag(1500, 50, l)).toBe(2000);
  });

  it('uses the proportional mapping and scrolls the content when the document is taller than the minimap', () => {
    const s = state({ scrollHeight: 20000 }); // 2000px of minimap content in a 1000px minimap
    const top = sliderLayout(s);
    expect(top).toMatchObject({ sliderTop: 0, contentTop: 0, sliderHeight: 100 });
    expect(top.ratio).toBeCloseTo(900 / 19000);
    const end = sliderLayout({ ...s, scrollTop: 19000 });
    expect(end.sliderTop).toBeCloseTo(900);
    expect(end.contentTop).toBeCloseTo(1000); // the last minimap content px sits at the bottom edge
    expect(scrollFromDrag(0, 900, top)).toBe(19000);
    expect(scrollFromDrag(0, 2000, top)).toBe(19000);
    expect(scrollFromDrag(5000, -9999, top)).toBe(0);
  });

  it('keeps fitted artwork and the lens region stationary with a minimum-height slider', () => {
    const s = state({ scrollHeight: 20000, viewportHeight: 100, minimapHeight: 400, scale: 0.02, scrollTop: 19900 });
    expect(sliderLayout(s)).toMatchObject({ sliderTop: 396, sliderHeight: 4, contentTop: 0 });
  });

  it('centres the viewport on a clicked track point', () => {
    const s = state();
    expect(scrollForPoint(200, sliderLayout(s), s)).toBe(1500);
    expect(scrollForPoint(10, sliderLayout(s), s)).toBe(0);
    const tall = state({ scrollHeight: 20000, scrollTop: 19000 });
    expect(scrollForPoint(1000, sliderLayout(tall), tall)).toBe(19000);
  });

  it('does nothing for a document shorter than the viewport', () => {
    const l = sliderLayout(state({ scrollHeight: 600 }));
    expect(l.ratio).toBe(0);
    expect(scrollFromDrag(0, 300, l)).toBe(0);
  });

  it('lists the tiles under the visible minimap', () => {
    expect(visibleTiles(0, 1000, 1000)).toEqual([0]);
    expect(visibleTiles(1500, 1000, 1000)).toEqual([1, 2]);
  });
});
