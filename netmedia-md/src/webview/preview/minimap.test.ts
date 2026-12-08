import { describe, expect, it } from 'vitest';
import { scrollTo, viewRect } from './minimap';
import { findMatches } from './mermaidViewer';

const box = { left: 0, top: 0, width: 400, height: 200, scrollWidth: 1600, scrollHeight: 800 };

describe('minimap', () => {
  it('maps the visible part to fractions of the whole', () => {
    expect(viewRect(box)).toEqual({ x: 0, y: 0, w: 0.25, h: 0.25 });
    expect(viewRect({ ...box, left: 1200, top: 600 })).toEqual({ x: 0.75, y: 0.75, w: 0.25, h: 0.25 });
    expect(viewRect({ ...box, scrollWidth: 300, scrollHeight: 100 })).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
  it('centres the view on a point, clamped to the scroll range', () => {
    expect(scrollTo(box, 0.5, 0.5)).toEqual({ left: 600, top: 300 });
    expect(scrollTo(box, 0, 0)).toEqual({ left: 0, top: 0 });
    expect(scrollTo(box, 1, 1)).toEqual({ left: 1200, top: 600 });
  });
});

describe('find a step', () => {
  const labels = ['Order received', 'Ček stanja', 'Send  invoice', 'Paid?'];
  it('matches case- and accent-insensitively, folding spaces', () => {
    expect(findMatches(labels, 'cek')).toEqual([1]);
    expect(findMatches(labels, 'SEND INVOICE')).toEqual([2]);
    expect(findMatches(labels, 'e')).toEqual([0, 1, 2]);
  });
  it('finds nothing for an empty query', () => {
    expect(findMatches(labels, '   ')).toEqual([]);
  });
});
