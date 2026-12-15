// Lens label placement, clipping and collision regressions at a compressed document scale.
import { expect, it } from 'vitest';
import type { Leaf } from './geometry';
import { layoutHeadingLabels, type LensHeadingStyle } from './lensHeadings';
import type { DocLayout } from './measure';

const style: LensHeadingStyle = { family: 'Georgia', sizes: [34, 25.5, 21.25],
  colours: { ink: '#123', muted: '#456', backdrop: '#fff', opacity: .85 } };

function heading(top: number, level: number, text: string): Leaf {
  return { kind: 'heading', left: 0, top, width: 900, height: 20, charPx: 10, lineHeight: 20, padTop: 0,
    text, heading: { text, level, padBottom: 0 } };
}

function labels(leaves: Leaf[], top = 0, width = 270) {
  const layout: DocLayout = { leaves, boxes: [], diagrams: [], marks: [], markers: [], headings: [], changes: [], maxChangeHeight: 0,
    scrollHeight: 1200, columnWidth: 900, columnLeft: 0, bodyLineHeight: 30, bodyCharPx: 10, maxLeafHeight: 20 };
  return layoutHeadingLabels(layout, { x: .3, y: .1, inset: 3 }, top, 168, width, 2, style,
    (_, text) => ({ width: text.length * 5, left: 1, right: text.length * 5 + 2, ascent: 6, descent: 5 }));
}

it('gives a later higher-level heading priority and breaks same-level ties in document order', () => {
  const lower = heading(100, 2, 'Lower');
  const higher = heading(200, 1, 'Higher');
  const tied = heading(260, 1, 'Tied');
  const nested = heading(430, 3, 'Nested');
  const placed = labels([lower, higher, tied, nested]);
  expect([...placed.keys()]).toEqual([higher, nested]);
  expect(placed.get(higher)?.y).toBe(21);
  expect(placed.get(nested)?.y).toBe(44);
});

it('uses the document size hierarchy, fits the measured ink, and uses the H3 size at levels 4–6', () => {
  const headings = [1, 2, 3, 4, 5, 6].map((level, i) => heading(i * 220, level, 'A long visible heading'));
  const placed = [...labels(headings, 0, 37).values()];
  expect(placed.map(label => label.font)).toEqual([
    '600 14px Georgia', '600 11.3px Georgia', ...Array(4).fill('600 10px Georgia'),
  ]);
  expect(placed.every(label => label.text === 'A lon…' && label.right === 37)).toBe(true);
});

it('considers the winning label just above a crop before placing a lower level at its edge', () => {
  const higher = heading(100, 1, 'Higher');
  const lower = heading(240, 2, 'Lower');
  expect([...labels([higher, lower], 20)]).toEqual([]);
});
