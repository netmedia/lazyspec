// Hover lens text fitting and measurement cache tests with predictable glyph widths.
import { describe, expect, it, vi } from 'vitest';
import { cacheTextMetrics, fitHeading, fitHeadingPath } from './lensText';

const width = (text: string) => Array.from(text).length;

describe('lens text', () => {
  it('keeps the first and last section when middle components no longer fit', () => {
    const parts = ['Start', 'A long intermediate section', 'End'];
    expect(fitHeadingPath(parts, 60, width)).toBe(parts.join(' › '));
    expect(fitHeadingPath(parts, 15, width)).toBe('Start › … › End');
    expect(fitHeadingPath(parts, 11, width)).toBe('Start … End');
    expect(fitHeadingPath(parts, 8, width)).toBe('Star…End');
  });

  it('retains both ends of a long title or a two-heading path', () => {
    expect(fitHeadingPath(['Long title'], 7, width)).toBe('Lon…tle');
    expect(fitHeadingPath(['Start', 'Finish'], 7, width)).toBe('Sta…ish');
    expect(fitHeadingPath(['Title'], 0, width)).toBe('');
  });

  it('keeps whole words where possible and favours the current section', () => {
    expect(fitHeadingPath(['Project setup', 'An intermediate section', 'First steps'], 25, width))
      .toBe('Project › … › First steps');
    expect(fitHeadingPath(['Project setup', 'Middle', 'Installation steps'], 24, width))
      .toBe('Project › … › steps');
  });

  it('ends a canvas heading with an ellipsis without splitting a surrogate pair', () => {
    expect(fitHeading('Hello world', 12, width)).toBe('Hello world');
    expect(fitHeading('Hello world', 8, width)).toBe('Hello w…');
    expect(fitHeading('🧭 Directions', 2, width)).toBe('🧭…');
    expect(fitHeading('Title', 0, width)).toBe('');
  });

  it('reuses canvas measurements for matching text and font', () => {
    const measureText = vi.fn(() => ({ width: 22, actualBoundingBoxAscent: 6 }));
    const ctx = { font: '', measureText } as unknown as CanvasRenderingContext2D;
    const measure = cacheTextMetrics(ctx);
    const box = measure('11px sans-serif', 'Heading');
    expect(box).toMatchObject({ width: 22, ascent: 6 });
    expect(measure('11px sans-serif', 'Heading')).toBe(box);
    expect(measure('600 10px sans-serif', 'Heading')).toEqual(box);
    expect(measureText).toHaveBeenCalledTimes(2);
    expect(ctx.font).toBe('600 10px sans-serif');
  });
});
