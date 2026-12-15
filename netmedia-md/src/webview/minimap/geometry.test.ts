// Minimap geometry tests for scaling, wrapping, coloured runs and box placement.
import { describe, expect, it } from 'vitest';
import { boxRun, diagramRun, codeLines, firstFrom, FITTED_HEADING_HEIGHT, fitScale, leafBand, leafLines, leafRuns, lensScale, miniScale, MINI_LINE, textDetail, wrapWords, type Leaf } from './geometry';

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

  it('splits adjacent tokens at their source offsets on both code lines and wrapped lines', () => {
    const s = miniScale(20, 10, 4);
    const code = leaf({ kind: 'code', pre: true, height: 40, text: 'fn("abc")\n  // ok', colours: [
      { start: 0, end: 2, style: { colour: 'blue' } },
      { start: 3, end: 8, style: { colour: 'green' } },
      { start: 12, end: 17, style: { colour: 'grey' } },
    ] });
    const coloured = (block: Leaf) => leafRuns(block, s).map(r => [r.x, r.w, r.colour]);
    expect(coloured(code)).toEqual([[4, 2, 'blue'], [6, 1, undefined], [7, 5, 'green'], [12, 1, undefined],
      [6, 2, 'grey'], [9, 2, 'grey']]);
    expect(coloured({ ...code, pre: false, height: 80, width: 40 })).toEqual([[4, 2, 'blue'], [6, 1, undefined],
      [7, 1, 'green'], [4, 4, 'green'], [4, 1, undefined], [6, 2, 'grey'], [4, 2, 'grey']]);
  });

  it('fits oversized diagram art into the visible strip without changing its aspect ratio', () => {
    const box = { top: 100, left: -200, width: 1000, height: 400, kind: 'box' as const };
    const s = miniScale(20, 10, 6);
    const r = diagramRun(box, s, 60, 2.5);
    expect(r).toEqual({ x: 6, y: 20.4, w: 48, h: 19.2, kind: 'box' });
  });

  it('fits the whole document into the strip height, never enlarging a short one', () => {
    const s = miniScale(20, 10, 6);
    expect(fitScale(s, 1000, 500)).toBe(s); // 1000 px page → 100 px strip content: fits already
    expect(fitScale(s, 10000, 500)).toEqual({ ...s, y: 0.05 });
    expect(lensScale(s, 2)).toEqual({ x: 0.2, y: 0.2, inset: 12 });
  });

  it('fades compressed text progressively and keeps natural and lens scales at full detail', () => {
    const natural = miniScale(20, 10);
    expect(textDetail(natural, 20)).toBe(1);
    expect(textDetail({ ...natural, y: 0.097 }, 20)).toBe(1);
    expect(textDetail(lensScale(natural, 2), 20)).toBe(1);
    expect(textDetail({ ...natural, y: 0.06 }, 20)).toBeCloseTo(0.632);
    expect(textDetail({ ...natural, y: 0.01 }, 20)).toBe(0.28);
  });

  it('merges a compressed block and keeps a centered minimum-height heading', () => {
    const s = { ...miniScale(20, 10), y: 0.01 };
    const block = leaf({ top: 100, left: 20, height: 200, text: 'several words '.repeat(20) });
    expect(leafBand(block, s)).toMatchObject({ x: 8, y: 1, w: 10, h: 2 });
    const heading = leaf({ top: 200, height: 20, text: 'Heading', kind: 'heading' });
    const band = leafBand(heading, s, FITTED_HEADING_HEIGHT);
    expect(band.h).toBe(1.75);
    expect(band.y + band.h / 2).toBeCloseTo(2.1);
  });

  it('maps boxes and finds the first block at a page offset', () => {
    expect(boxRun({ top: 40, left: 10, width: 100, height: 20, kind: 'box' }, miniScale(20, 10, 0))).toEqual({ x: 1, y: 4, w: 10, h: 2, kind: 'box' });
    const items = [{ top: 0 }, { top: 10 }, { top: 10 }, { top: 30 }];
    expect(firstFrom(items, 10)).toBe(1);
    expect(firstFrom(items, 11)).toBe(3);
    expect(firstFrom(items, 99)).toBe(4);
  });
});
