// Minimap canvas tests for theme colours, text runs and diagram thumbnails.
import { describe, expect, it, vi } from 'vitest';
import { colourAlpha, paintRegion, paintTile, readPaletteSteps, type Palette } from './paint';
import type { DocLayout } from './measure';
import { fitScale, lensScale, miniScale } from './geometry';

describe('minimap foreground opacity', () => {
  it('reads the alpha of computed colours', () => {
    expect(colourAlpha('rgb(0, 0, 0)')).toBe(1);
    expect(colourAlpha('rgba(0, 0, 0, 0.5)')).toBe(0.5);
    expect(colourAlpha('rgb(0 0 0 / 25%)')).toBe(0.25);
    expect(colourAlpha('color(srgb 0 0 0)')).toBe(1);
  });
});

it('draws the winning lens label and divider, with a normal bar for the overlapping heading', () => {
  const fillText = vi.fn();
  const rectangles: { colour: string; alpha: number; coords: number[] }[] = [];
  const ctx = {
    fillStyle: '', font: '', globalAlpha: 1, setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), rect: vi.fn(),
    save: vi.fn(), restore: vi.fn(), clip: vi.fn(), fill: vi.fn(), fillText,
    fillRect(...coords: number[]) { rectangles.push({ colour: this.fillStyle, alpha: this.globalAlpha, coords }); },
  };
  const canvas = { width: 72, height: 100, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const leaf = { top: 100, left: 0, width: 300, height: 30, kind: 'heading', text: 'A wide section heading',
    heading: { text: 'A wide section heading', level: 1, padBottom: 0, divider: '#aaa' }, charPx: 10, lineHeight: 30, padTop: 0 } as const;
  const layout: DocLayout = {
    leaves: [leaf, { ...leaf, top: 130, heading: { ...leaf.heading, level: 2 } }, { ...leaf, top: 800 }],
    boxes: [], diagrams: [], marks: [{ ...leaf, kind: 'heading' }], markers: [], headings: [], changes: [], maxChangeHeight: 0,
    scrollHeight: 1000, columnWidth: 300, columnLeft: 0, bodyLineHeight: 20, bodyCharPx: 10, maxLeafHeight: 30,
  };
  const palette = { heading: '#8bf', alpha: 1, textAlpha: .6 } as Palette;
  const scale = lensScale(miniScale(20, 10), 2);
  paintRegion(canvas, 0, 100, layout, scale, palette, 1, undefined, undefined,
    { family: 'sans-serif', measure: (_, text) => ({ width: text.length * 5, left: 0, right: 0, ascent: 7, descent: 6 }),
      heading: { family: 'serif', sizes: [34, 25.5, 21.25], colours: { ink: '#123', muted: '#456', backdrop: '#fff', opacity: .85 } } });
  expect(fillText.mock.calls).toEqual([['A wide sec…', 12, 23]]);
  expect(ctx.font).toBe('600 14px serif');
  expect(ctx.fillStyle).toBe('#123');
  expect(rectangles).toEqual([
    { colour: '#fff', alpha: .85, coords: [10, 14, 59, 18] },
    { colour: '#aaa', alpha: .25, coords: [12, 31, 60, 1] },
  ]);
  expect(ctx.fill).toHaveBeenCalledTimes(1); // The fallback bar only. The strip's original rule is suppressed.

  fillText.mockClear(); ctx.fill.mockClear();
  paintTile(canvas, 0, 100, layout, miniScale(20, 10), palette, 1);
  expect(fillText).not.toHaveBeenCalled();
  expect(ctx.fill).toHaveBeenCalled();
});

it('paints syntax colours, plain code, callout titles and property keys in their own colours', () => {
  const fills: string[] = [];
  const ctx = {
    fillStyle: '', setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), rect: vi.fn(),
    save: vi.fn(), restore: vi.fn(), clip: vi.fn(),
    fill() { fills.push(this.fillStyle); },
  };
  const canvas = { width: 120, height: 100, getContext: () => ctx } as unknown as HTMLCanvasElement;
  const base = { left: 0, width: 100, height: 20, charPx: 10, lineHeight: 20, padTop: 0 };
  const layout: DocLayout = {
    leaves: [
      { ...base, top: 0, text: 'key value', kind: 'code', pre: true, colours: [{ start: 0, end: 3, style: { colour: '#abcdef' } }] },
      { ...base, top: 20, text: 'Warning body', kind: 'text', colours: [{ start: 0, end: 7, style: { kind: 'warning' } }] },
      { ...base, top: 40, text: 'key', kind: 'muted' },
    ],
    boxes: [], diagrams: [], marks: [], markers: [], headings: [], changes: [], maxChangeHeight: 0,
    scrollHeight: 1000, columnWidth: 1000, columnLeft: 0, bodyLineHeight: 20, bodyCharPx: 10, maxLeafHeight: 20,
  };
  const palette = { code: '#f80', warning: '#fa0', text: '#fff', muted: '#888', alpha: 1, textAlpha: 0.6 } as Palette;
  paintTile(canvas, 0, 100, layout, miniScale(20, 10), palette, 1);
  expect(fills).toEqual(['#fa0', '#fff', '#888', '#abcdef', '#f80']);
});

describe('change backgrounds', () => {
  it('reads change colours through the shared CSS variables', () => {
    const probe = document.createElement('span');
    document.body.append(probe);
    try {
      const steps = readPaletteSteps(probe);
      let step = steps.next();
      while (!step.done) step = steps.next();
      expect(step.value).toMatchObject({
        added: 'var(--change-added)',
        removed: 'var(--change-removed)',
        changed: 'var(--change-changed)',
        moved: 'var(--change-moved)',
      });
    } finally { probe.remove(); }
  });

  function fixture() {
    const draw: { colour: string; alpha: number; rects: number[][] }[] = [];
    const ctx = {
      fillStyle: '', globalAlpha: 1, setTransform: vi.fn(), clearRect: vi.fn(), rects: [] as number[][],
      save: vi.fn(), restore: vi.fn(), clip: vi.fn(),
      beginPath() { this.rects = []; },
      rect(...coords: number[]) { this.rects.push(coords); },
      fill() { draw.push({ colour: this.fillStyle, alpha: this.globalAlpha, rects: this.rects }); },
    };
    const canvas = { width: 240, height: 200, getContext: () => ctx } as unknown as HTMLCanvasElement;
    const palette = { added: 'green', removed: 'red', changed: 'blue', moved: 'purple', text: 'white',
      alpha: .5, textAlpha: .6, changeAlpha: .46 } as Palette;
    const layout: DocLayout = {
      boxes: [], diagrams: [], marks: [], markers: [], headings: [], changes: [], maxChangeHeight: 24,
      leaves: [{ top: 500, left: 0, width: 500, height: 24, text: 'words', kind: 'text', charPx: 10, lineHeight: 24, padTop: 0 }],
      scrollHeight: 100_000, columnWidth: 1000, columnLeft: 0, bodyLineHeight: 24, bodyCharPx: 10, maxLeafHeight: 24,
    };
    return { canvas, layout, palette, draw };
  }

  it('paints full-width block bands below normal ink and keeps the gutter at low foreground opacity', () => {
    const { canvas, layout, palette, draw } = fixture();
    layout.changes = [{ top: 500, left: 0, width: 500, height: 24, kind: 'added', block: 'full' }];
    paintTile(canvas, 0, 100, layout, fitScale(miniScale(24, 10), layout.scrollHeight, 100), palette, 2);
    expect(draw).toEqual([
      { colour: 'green', alpha: .46, rects: [[0, 0, 120, 2]] },
      { colour: 'white', alpha: .3 * .28, rects: [[6, .5, 5, .5]] },
      { colour: 'green', alpha: 1, rects: [[0, 0, 3, 2]] },
    ]);
  });

  it('paints only a blue gutter tick and two word bands for a modified block in the lens', () => {
    const { canvas, layout, palette, draw } = fixture();
    layout.changes = [
      { top: 100, left: 0, width: 500, height: 24, kind: 'changed', block: 'gutter' },
      { top: 100, left: 20, width: 40, height: 24, kind: 'added', withinChangedBlock: true },
      { top: 100, left: 80, width: 50, height: 24, kind: 'removed', withinChangedBlock: true },
    ];
    paintRegion(canvas, 20, 100, layout, lensScale(miniScale(24, 10), 2), palette, 2);
    expect(draw).toEqual([
      { colour: 'green', alpha: .46, rects: [[16, 16.5, 8, 4]] },
      { colour: 'red', alpha: .46, rects: [[28, 16.5, 10, 4]] },
      { colour: 'white', alpha: .3, rects: [[12, 84, 10, 2.5]] },
      { colour: 'blue', alpha: 1, rects: [[0, 16.5, 3, 4]] },
    ]);
  });

  it('paints a full line of inline background in the lens, even across a region boundary', () => {
    const { canvas, layout, palette, draw } = fixture();
    layout.changes = [
      { top: 100, left: 20, width: 500, height: 24, kind: 'added' },
      { top: 140, left: 20, width: 500, height: 24, kind: 'removed' },
    ];
    paintRegion(canvas, 20, 100, layout, lensScale(miniScale(24, 10), 2), palette, 2);
    expect(draw).toEqual([
      { colour: 'green', alpha: .46, rects: [[16, 16.5, 100, 4]] },
      { colour: 'red', alpha: .46, rects: [[16, 23.5, 100, 4]] },
      { colour: 'white', alpha: .3, rects: [[12, 84, 10, 2.5]] },
      { colour: 'green', alpha: 1, rects: [[0, 16.5, 3, 4]] },
      { colour: 'red', alpha: 1, rects: [[0, 23.5, 3, 4]] },
    ]);
  });

  it('fits a tiny change at the end of a long document and includes its expanded edge in a crop', () => {
    const { canvas, layout, palette, draw } = fixture();
    layout.changes = [{ top: 99_976, left: 0, width: 500, height: 24, kind: 'removed', block: 'full' }];
    const scale = fitScale(miniScale(24, 10), layout.scrollHeight, 100);
    paintRegion(canvas, 90, 9, layout, scale, palette, 2);
    expect(draw).toEqual([
      { colour: 'red', alpha: .46, rects: [[0, 98, 120, 2]] },
      { colour: 'red', alpha: 1, rects: [[0, 98, 3, 2]] },
    ]);
  });
});

describe('diagram painting', () => {
  const scale = miniScale(20, 10);
  const palette = { box: '#888', heading: '#8bf', raw: '#888', boxAlpha: .22, alpha: 1 } as Palette;

  function fixture() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const layout: DocLayout = {
      leaves: [], boxes: [], marks: [], markers: [], headings: [], changes: [], maxChangeHeight: 0,
      diagrams: [{
        top: 100, left: 0, width: 400, height: 300, kind: 'box', svg,
        surface: { top: 150, left: 0, width: 400, height: 200, kind: 'box' },
      }],
      scrollHeight: 1000, columnWidth: 1000, columnLeft: 0, bodyLineHeight: 20, bodyCharPx: 10, maxLeafHeight: 0,
    };
    const ctx = {
      setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), fill: vi.fn(), drawImage: vi.fn(),
      strokeRect: vi.fn(), setLineDash: vi.fn(), save: vi.fn(), restore: vi.fn(), clip: vi.fn(),
    };
    const canvas = { width: 120, height: 100, getContext: () => ctx } as unknown as HTMLCanvasElement;
    return { svg, layout, ctx, canvas };
  }

  it('keeps the full diagram slot visibly filled before and after the thumbnail decodes', () => {
    const { svg, layout, ctx, canvas } = fixture();
    Object.defineProperty(svg, 'viewBox', { value: { baseVal: { width: 400, height: 200 } } });
    const image = new Image();
    paintTile(canvas, 0, 100, layout, scale, palette, 1, () => ({ aspect: 2 }));
    expect(ctx.rect).toHaveBeenNthCalledWith(3, 6, 10, 40, 30);
    expect(ctx.rect).toHaveBeenCalledTimes(6); // Two clips, the full band and two connected nodes.
    expect(ctx.drawImage).not.toHaveBeenCalled();
    ctx.rect.mockClear();
    paintTile(canvas, 0, 100, layout, scale, palette, 1, () => ({ aspect: 2, image }));
    expect(ctx.rect).toHaveBeenCalledTimes(3);
    expect(ctx.rect).toHaveBeenLastCalledWith(6, 10, 40, 30);
    expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(image, 6, 15, 40, 20);
  });

  it('uses the cached SVG for the strip and a cropped lens even when no diagram is mounted', () => {
    const { layout, ctx, canvas } = fixture();
    layout.diagrams[0].svg = null;
    layout.diagrams[0].source = 'flowchart LR\nA-->B';
    const image = new Image();
    const cached = vi.fn(() => ({ aspect: 2, image }));
    paintTile(canvas, 0, 100, layout, { ...scale, y: .01 }, palette, 1, undefined, cached);
    expect(ctx.drawImage).toHaveBeenLastCalledWith(image, 24, 1.5, 4, 2);
    ctx.drawImage.mockClear();
    paintRegion(canvas, 30, 20, layout, scale, palette, 1, undefined, cached);
    expect(ctx.setTransform).toHaveBeenLastCalledWith(1, 0, 0, 1, 0, -30);
    expect(ctx.rect).toHaveBeenLastCalledWith(6, 10, 40, 30);
    expect(cached).toHaveBeenCalledWith(layout.diagrams[0].source);
    expect(ctx.drawImage).toHaveBeenCalledExactlyOnceWith(image, 6, 15, 40, 20);
  });

  it('fills a loading image slot before drawing its dashed outline', () => {
    const { layout, ctx, canvas } = fixture();
    layout.diagrams = [];
    layout.boxes = [{ top: 100, left: 0, width: 400, height: 200, kind: 'box', image: new Image() }];
    paintTile(canvas, 0, 100, layout, scale, palette, 1);
    expect(ctx.rect).toHaveBeenCalledTimes(3);
    expect(ctx.rect).toHaveBeenLastCalledWith(6, 10, 40, 20);
    expect(ctx.setLineDash).toHaveBeenCalledWith([2, 1.5]);
    expect(ctx.drawImage).not.toHaveBeenCalled();
  });

  it('clips all document ink to the projected column and region at device scale', () => {
    const { layout, ctx, canvas } = fixture();
    layout.columnWidth = 500;
    layout.boxes = [{ top: 100, left: 0, width: 4000, height: 200, kind: 'codeBand' }];
    paintRegion(canvas, 2, 20, layout, scale, { ...palette, codeBand: 'black' }, 2);
    expect(ctx.clip).toHaveBeenCalledTimes(2);
    expect(ctx.rect).toHaveBeenNthCalledWith(1, 0, 2, 56, 20);
    expect(ctx.rect).toHaveBeenNthCalledWith(3, 0, 2, 56, 20);
    expect(ctx.restore).toHaveBeenCalledTimes(2);
  });
});
