// Pixel geometry of change bands in the fitted minimap strip.
import { describe, expect, it } from 'vitest';
import { stripBandGeometry } from './stripMapping';

describe('strip band geometry', () => {
  const projection = { scaleY: 0.05, pageHeight: 16000, dpr: 2 };

  it('centres the two-pixel minimum before snapping to device pixels', () => {
    expect(stripBandGeometry(118, 22, projection)).toEqual({ top: 5.5, height: 2 });
    expect(stripBandGeometry(226, 85, projection)).toEqual({ top: 11.5, height: 4.5 });
  });

  it('keeps minimum-height bands inside the scaled page', () => {
    expect(stripBandGeometry(0, 10, projection)).toEqual({ top: 0, height: 2 });
    expect(stripBandGeometry(15990, 10, projection)).toEqual({ top: 798, height: 2 });
  });
});
