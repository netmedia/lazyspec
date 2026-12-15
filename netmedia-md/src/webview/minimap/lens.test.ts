// Lens geometry, section paths and change totals at the visible crop.
import { describe, expect, it } from 'vitest';
import { fitScale, miniScale } from './geometry';
import { fitLens, headingPathAt, headingPaths, lensAnnotationLabel, lensChangeCount, lensPosition, lensPositionLabel, lensRegion, lensViewport, stripColumn } from './lens';
import type { ChangeBand } from './measureChanges';
import type { AnnotationMarker } from '../bookmarks/annotationMarker';

describe('minimap lens', () => {
  const natural = miniScale(20, 10);

  it('counts bookmarks that overlap the current crop and labels them in the header', () => {
    const count = lensAnnotationLabel([
      { kind: 'bookmark', top: 10, height: 20, width: 0, left: 0 },
      { kind: 'bookmark', top: 90, height: 20, width: 0, left: 0 },
    ], 20, 20, 80);
    expect(count).toBe('1 bookmark');
    const entry = { kind: 'bookmark', top: 10, left: 0, height: 10, width: 0, color: 'blue' } as const;
    const annotations: AnnotationMarker[] = [
      { ...entry, annotationType: 'todo', label: 'Fix pricing' },
      { ...entry, annotationType: 'note', label: 'Check spec' },
      { ...entry, annotationType: 'note', label: '' },
    ];
    expect(lensAnnotationLabel(annotations, 10, 0, 40)).toBe('1 todo · 2 notes: Fix pricing, Check spec');
  });

  it('fits a 264px lens column and keeps the strip gutters at different width settings', () => {
    const { width, height } = lensViewport(1512, 945);
    expect([width, height]).toEqual([270, 168]);
    const zoom = fitLens(natural, 1000, width);
    expect(zoom.x * 1000).toBe(264);
    expect(zoom.y).toBe(2 * natural.y);
    for (const stripWidth of [48, 120, 138]) {
      const strip = stripColumn(natural, 1000, stripWidth);
      expect(strip.inset).toBe(10);
      expect(strip.x * 1000 + strip.inset).toBeCloseTo(stripWidth - 13);
      expect(fitScale(strip, 10_000, 500).y).toBe(0.05);
    }
    expect(zoom.x / stripColumn(natural, 1000, 138).x).toBeCloseTo(264 / 115);
  });

  it('bounds zoom for narrow columns and fits wide columns in a small window', () => {
    expect(fitLens(natural, 20, 270).x / natural.x).toBe(4);
    const { width, height } = lensViewport(250, 140);
    const zoom = fitLens(natural, 4500, width);
    expect(zoom.x * 4500 + 2 * zoom.inset).toBeCloseTo(width);
    expect(zoom.y).toBe(natural.y);
    expect(lensPosition(100, 202, width, height, 250, 140)).toEqual({ top: 8, right: 8 });
  });

  it('anchors to the projected crop and accounts for the complete panel when clamping', () => {
    const { top, bandTop, bandHeight } = lensRegion(130, 20, 0.1, 0.3, 10_000, 168);
    expect(top).toBe(366);
    expect(bandTop).toBe(102);
    expect(bandHeight).toBeCloseTo(56);
    expect(lensPosition(bandTop, 1392, 270, 168, 1512, 945)).toEqual({ top: bandTop, right: 128 });
    expect(lensPosition(940, 1392, 270, 168, 1512, 945).top).toBe(724);
    expect(lensRegion(2, 0, 0.1, 0.3, 200, 168)).toEqual({ top: 0, bandTop: 0, bandHeight: 20 });
  });

  it('finds the nearest heading and replaces ancestors at the same or deeper level', () => {
    const paths = headingPaths([
      { top: 10, level: 1, text: 'Title' },
      { top: 40, level: 2, text: 'Install' },
      { top: 50, level: 4, text: 'Windows' },
      { top: 80, level: 2, text: 'Deploy' },
      { top: 100, level: 1, text: 'Appendix' },
    ]);
    expect(headingPathAt(paths, 9)).toBeUndefined();
    expect(headingPathAt(paths, 50)).toEqual(['Title', 'Install', 'Windows']);
    expect(headingPathAt(paths, 95)).toEqual(['Title', 'Deploy']);
    expect(headingPathAt(paths, 100)).toEqual(['Appendix']);
  });

  it('counts intersecting blocks and wrapped inline changes once each', () => {
    const band = { left: 0, width: 100, height: 20, kind: 'added' } as const;
    const changes: ChangeBand[] = [
      { ...band, top: 0, block: 'full' },
      { ...band, top: 20, inline: 0 },
      { ...band, top: 40, inline: 0 },
      { ...band, top: 50, kind: 'changed', block: 'gutter' },
      { ...band, top: 50, inline: 1, withinChangedBlock: true },
      { ...band, top: 60, inline: 2 },
    ];
    expect(lensChangeCount(changes, 20, 20, 60)).toBe(2);
    expect(lensChangeCount(changes, 20, 60, 65)).toBe(2);
    expect(lensChangeCount(changes, 20, 70, 90)).toBe(1);
    expect(lensChangeCount([], 0, 20, 60)).toBe(0);
  });

  it('formats the position with only nonzero change totals', () => {
    expect(lensPositionLabel(420, 1000, 2)).toBe('42% · 2 changes');
    expect(lensPositionLabel(416, 1000, 1)).toBe('42% · 1 change');
    expect(lensPositionLabel(420, 1000, 0)).toBe('42%');
  });

  it('reports the direction and whole screens from the nearest viewport edge', () => {
    expect(lensPositionLabel(420, 1000, 2, { top: 100, height: 80 })).toBe('↓ 3 screens · 42% · 2 changes');
    expect(lensPositionLabel(419, 1000, 0, { top: 420, height: 80 })).toBe('↑ 1 screen · 42%');
    expect(lensPositionLabel(420, 1000, 0, { top: 340, height: 80 })).toBe('here · 42%');
  });
});
