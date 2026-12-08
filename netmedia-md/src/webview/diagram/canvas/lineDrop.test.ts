import { describe, expect, it } from 'vitest';
import { magnetTarget } from './lineDrop';

const box = (id: string, x: number, y: number, w = 120, h = 50) =>
  ({ id, c: { x, y }, r: new DOMRect(x - w / 2, y - h / 2, w, h) });

describe('magnetic connector drop', () => {
  const a = box('a', 100, 100), b = box('b', 400, 100), c = box('c', 100, 400);
  const samples = new Map([['L1:0', Array.from({ length: 30 }, (_, i) => ({ x: 160 + i * 6, y: 100 }))]]); // a → b along y = 100

  it('takes the connector under the pointer first', () => {
    expect(magnetTarget({ x: 0, y: 0 }, samples, [a, b, c], 'L9:0')).toEqual({ kind: 'edge', key: 'L9:0' });
  });

  it('snaps to a connector within reach', () => {
    expect(magnetTarget({ x: 250, y: 120 }, samples, [a, b, c], null)).toEqual({ kind: 'edge', key: 'L1:0' });
  });

  it('joins two neighbouring steps when dropped between them, in reading order', () => {
    const t = magnetTarget({ x: 110, y: 250 }, new Map(), [a, b, c], null);
    expect(t?.kind).toBe('pair');
    if (t?.kind === 'pair') expect([t.from.id, t.to.id]).toEqual(['a', 'c']); // top to bottom
  });

  it('does nothing over a step or far from everything', () => {
    expect(magnetTarget({ x: 100, y: 100 }, new Map(), [a, b, c], null)).toBeNull();
    expect(magnetTarget({ x: 900, y: 900 }, new Map(), [a, b, c], null)).toBeNull();
  });
});
