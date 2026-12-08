import { describe, expect, it } from 'vitest';
import { boxRun, diagramRun, codeLines, firstFrom, leafLines, leafRuns, miniScale, MINI_LINE, wrapWords, type Leaf } from './geometry';

const leaf = (over: Partial<Leaf> = {}): Leaf => ({ top: 0, left: 0, width: 100, height: 20, text: '', kind: 'text', charPx: 10, lineHeight: 20, padTop: 0, ...over });

describe('minimap geometry', () => {
  it('scales one body line to MINI_LINE px and one body character to 1px', () => {
    const s = miniScale(30, 8, 6);
    expect(30 * s.y).toBe(MINI_LINE);
    expect(8 * s.x).toBe(1);
    expect(s.inset).toBe(6);
  });

  it('wraps words greedily and splits words longer than a line', () => {
    expect(wrapWords('aa bb cc', 5)).toEqual([[[0, 2], [3, 2]], [[0, 2]]]);
    expect(wrapWords('abcdefgh', 3)).toEqual([[[0, 3]], [[0, 3]], [[0, 2]]]);
    expect(wrapWords('   ', 10)).toEqual([[]]);
  });

  it('keeps code indentation and line breaks', () => {
    expect(codeLines('a b\n  c\n')).toEqual([[[0, 1], [2, 1]], [[2, 1]]]);
  });

  it('re-wraps wider when the guess has more lines than were rendered', () => {
    // 8 columns would give 4 lines, but the block rendered 2.
    expect(leafLines(leaf({ text: 'aaaa bbbb cccc dddd', width: 80, height: 40 }))).toHaveLength(2);
  });

  it('places runs per line inside the line slot, after the inset and indent', () => {
    const s = miniScale(20, 10, 4);
    const runs = leafRuns(leaf({ top: 100, left: 20, text: 'ab cde fg', width: 60, height: 40 }), s);
    expect(runs.map(r => [r.x, r.w])).toEqual([[6, 2], [9, 3], [6, 2]]);
    expect(runs[0].y).toBeCloseTo(10 + 0.4);
    expect(runs[2].y).toBeCloseTo(12 + 0.4);
    expect(runs[0].h).toBeCloseTo(1.2);
  });

  it('fits oversized diagram art into the visible strip without changing its aspect ratio', () => {
    const box = { top: 100, left: -200, width: 1000, height: 400, kind: 'box' as const };
    const s = miniScale(20, 10, 6);
    const r = diagramRun(box, s, 60, 2.5);
    expect(r).toEqual({ x: 6, y: 20.4, w: 48, h: 19.2, kind: 'box' });
  });

  it('maps boxes and finds the first block at a page offset', () => {
    expect(boxRun({ top: 40, left: 10, width: 100, height: 20, kind: 'box' }, miniScale(20, 10, 0))).toEqual({ x: 1, y: 4, w: 10, h: 2, kind: 'box' });
    const items = [{ top: 0 }, { top: 10 }, { top: 10 }, { top: 30 }];
    expect(firstFrom(items, 10)).toBe(1);
    expect(firstFrom(items, 11)).toBe(3);
    expect(firstFrom(items, 99)).toBe(4);
  });
});
