// Minimap structure mark tests for rules, grids, list markers and image placeholders.
import { describe, expect, it } from 'vitest';
import { miniScale, type Mark } from './geometry';
import { markShapes } from './marks';

const s = miniScale(20, 10, 6); // x 0.1, y 0.1
const mark = (over: Partial<Mark>): Mark => ({ top: 100, left: 0, width: 600, height: 200, kind: 'quote', ...over });

describe('minimap structure marks', () => {
  it('draws a quote as a 1 px rule down its left edge', () => {
    expect(markShapes(mark({}), s)).toEqual([{ x: 6, y: 10, w: 1, h: 20, style: 'fill', colour: 'quote', alpha: 0.9 }]);
  });

  it('draws a callout as a tinted band under the text plus a rule in its tone', () => {
    const [band, rule] = markShapes(mark({ kind: 'callout', tone: 'warning' }), s);
    expect(band).toMatchObject({ w: 60, h: 20, colour: 'warning', under: true });
    expect(rule).toMatchObject({ w: 1, colour: 'warning', alpha: 1 });
  });

  it('draws a table outline, header band, column edges and row lines', () => {
    const shapes = markShapes(mark({ kind: 'table', cols: [200, 400], rows: [140, 180], head: 40 }), s);
    expect(shapes.map(sh => [sh.style, sh.under ?? false])).toEqual([
      ['stroke', false], ['fill', true], ['fill', false], ['fill', false], ['fill', false], ['fill', false],
    ]);
    expect(shapes[2].x).toBe(26);
    expect(shapes[4].y).toBe(14);
  });

  it('centres list and task markers on their slot', () => {
    expect(markShapes(mark({ kind: 'bullet', left: -20, width: 10, height: 20 }), s)[0]).toMatchObject({ x: 3.75, y: 10.25, w: 1.5, h: 1.5 });
    expect(markShapes(mark({ kind: 'taskDone', width: 16, height: 16 }), s)[0]).toMatchObject({ w: 2, h: 2, colour: 'check' });
  });

  it('marks a pending image with a dashed box and a picture mark when there is room', () => {
    const [band, ...details] = markShapes(mark({ kind: 'pending' }), s);
    expect(band).toMatchObject({ style: 'fill', colour: 'box', w: 60, h: 20, under: true });
    expect(details.map(sh => sh.style)).toEqual(['dash', 'stroke']);
    expect(markShapes(mark({ kind: 'pending', height: 40 }), s).map(sh => sh.style)).toEqual(['fill', 'dash']);
  });
});
