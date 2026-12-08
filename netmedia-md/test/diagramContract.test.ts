// The editorial flowchart contract: override lines (read, write, keep everything else), route corners, the geometry comparison, the
// override checks, and the contract's metrics against the Guide renderer's golden geometry (test/fixtures/diagram-parity/guide.json).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  FLOW, FLOW_METRICS, checkOverrides, compareGeometry, corners, emptyOverrides, readOverrides, writeOverrides, type FlowGeometry,
} from '../src/shared/diagramContract';

const golden = JSON.parse(readFileSync(join(__dirname, 'fixtures/diagram-parity/guide.json'), 'utf8')) as {
  renderer: string; charts: { name: string; source: string; overridesOf?: string; article: FlowGeometry; phone: FlowGeometry }[];
};
const chart = golden.charts.find((c) => c.name === 'how-work-starts')!;
const node = (g: FlowGeometry, id: string) => g.nodes.find((n) => n.id === id)!;

describe('override lines', () => {
  const source = 'flowchart TD\n  a --> b\n  b -->|No| c\n  %% guide-link a #start\n';

  it('reads every kind, rounds to 0.5 px and skips malformed lines and repeats', () => {
    const o = readOverrides(source + '  %% md-layout move b 10.3 -4\n  %% md-layout gap a b 24\n  %% md-layout side c right\n'
      + '  %% md-layout route b c 120 40 120 90\n  %% md-layout move b 99 99\n  %% md-layout move x\n  %% md-layout gap a b 9e9\n');
    expect(o.move.get('b')).toEqual({ dx: 10.5, dy: -4 });
    expect(o.gap.get('a>b')).toBe(24);
    expect(o.side.get('c')).toBe('right');
    expect(o.route.get('b>c')).toEqual([[120, 40], [120, 90]]);
    expect(o.move.size).toBe(1);
  });

  it('rounds like PHP (halves away from zero), keeps the corner limit and reads only ASCII spaces', () => {
    const o = readOverrides('flowchart TD\n  %% md-layout move a -0.25 0.25\n  %% md-layout gap a b 2.75\n'
      + '  %% md-layout route a b ' + Array.from({ length: 17 }, (_, i) => `${i} ${i}`).join(' ') + '\n'
      + '  %% md-layout route b c ' + Array.from({ length: 16 }, (_, i) => `${i} ${i}`).join(' ') + '\n  %% md-layout side a\u00a0left\n');
    expect(o.move.get('a')).toEqual({ dx: -0.5, dy: 0.5 });
    expect(o.gap.get('a>b')).toBe(3);
    expect(o.route.has('a>b')).toBe(false);
    expect(o.route.get('b>c')?.length).toBe(16);
    expect(o.side.size).toBe(0);
  });

  it('writes canonical lines before the first guide-link line, keeps the rest byte-exact, removes zeroed overrides', () => {
    const o = emptyOverrides();
    o.route.set('b>c', [[1, 2], [1, 8]]);
    o.move.set('b', { dx: 0, dy: 16 });
    o.side.set('c', 'left');
    const written = writeOverrides(source, o);
    expect(written).toBe('flowchart TD\n  a --> b\n  b -->|No| c\n  %% md-layout side c left\n  %% md-layout move b 0 16\n'
      + '  %% md-layout route b c 1 2 1 8\n  %% guide-link a #start\n');
    expect(readOverrides(written)).toEqual(o);
    o.move.set('b', { dx: 0, dy: 0 });
    o.side.clear();
    o.route.clear();
    expect(writeOverrides(written, o)).toBe(source);
  });

  it('keeps CRLF line endings', () => {
    const o = emptyOverrides();
    o.gap.set('a>b', 12);
    expect(writeOverrides('flowchart TD\r\n  a --> b', o)).toBe('flowchart TD\r\n  a --> b\r\n  %% md-layout gap a b 12');
  });
});

describe('route corners', () => {
  it('reduces a bend with a quadratic corner to start, corner, end', () => {
    // M0,0 V22 Q0,30 8,30 H92 Q100,30 100,38 V60
    const pts = [{ x: 0, y: 0 }, { x: 0, y: 22 }, { x: 0, y: 30, control: true }, { x: 8, y: 30 }, { x: 92, y: 30 },
      { x: 100, y: 30, control: true }, { x: 100, y: 38 }, { x: 100, y: 60 }];
    expect(corners(pts)).toEqual([[0, 0], [0, 30], [100, 30], [100, 60]]);
  });
});

describe('geometry comparison', () => {
  it('matches itself and ignores where a surface places the drawing', () => {
    const moved = { ...chart.article, nodes: chart.article.nodes.map((n) => ({ ...n, x: n.x + 30, y: n.y - 7 })),
      edges: chart.article.edges.map((e) => ({ ...e, points: e.points.map(([x, y]) => [x + 30, y - 7] as [number, number]) })),
      labels: chart.article.labels.map((l) => ({ ...l, x: l.x + 30, y: l.y - 7 })) };
    expect(compareGeometry(chart.article, moved)).toEqual([]);
  });

  it('names each difference over 1 px', () => {
    const other = structuredClone(chart.article);
    node(other, 'fit').w += 4;
    other.nodes.find((n) => n.id === 'talk')!.shape = 'rect';
    other.edges[0].points[1][1] += 3;
    const diff = compareGeometry(chart.article, other);
    expect(diff).toContain('node talk: shape round vs rect');
    expect(diff.some((d) => d.startsWith('node fit: w '))).toBe(true);
    expect(diff.some((d) => d.startsWith('link talk>fit: route'))).toBe(true);
  });

  it('checks each override against the same surface without overrides', () => {
    const o = readOverrides('%% md-layout move ongoing 0 16\n%% md-layout side stop right');
    expect(checkOverrides(chart.article, chart.article, o)).toEqual(['move ongoing 0 16: moved +0 +0', 'side stop right: drawn on the left']);
  });
});

describe('contract metrics against the reference geometry (Guide renderer)', () => {
  const g = chart.article;
  const spine = ['talk', 'fit', 'review', 'plan', 'build', 'decide', 'ongoing'];
  const centre = (id: string) => node(g, id).x + node(g, id).w / 2;

  it('comes from the renderer named in the contract', () => {
    expect(golden.renderer).toBe('r5');
  });

  it('draws one centred spine of equal-width steps, diamonds of 1.5:1 sharing one size', () => {
    for (const id of spine) expect(centre(id)).toBe(centre('talk'));
    const steps = spine.map((id) => node(g, id)).filter((n) => n.shape !== 'diamond');
    expect(new Set(steps.map((n) => n.w)).size).toBe(1);
    expect(steps[0].w).toBeGreaterThanOrEqual(FLOW.spineMin);
    const diamonds = g.nodes.filter((n) => n.shape === 'diamond');
    expect(diamonds.map((n) => n.id)).toEqual(['fit', 'plan', 'decide']);
    for (const d of diamonds) expect(Math.abs(d.w / d.h - FLOW.diamondRatio)).toBeLessThan(0.02);
    expect(new Set(diamonds.map((n) => n.w + 'x' + n.h)).size).toBe(1);
  });

  it('keeps plain links at rankGap and labelled links at rankGapLabelled', () => {
    const m = FLOW_METRICS.article;
    for (let i = 1; i < spine.length; i++) {
      const a = node(g, spine[i - 1]), b = node(g, spine[i]);
      const labelled = g.labels.some((l) => l.from === a.id && l.to === b.id);
      expect([a.id, b.y - (a.y + a.h)]).toEqual([a.id, labelled ? m.rankGapLabelled : m.rankGap]);
    }
  });

  it('puts each dead end beside its decision, centred on it, with the label on the line', () => {
    for (const [exit, decision] of [['other', 'fit'], ['stop', 'plan']]) {
      const e = node(g, exit), d = node(g, decision);
      expect(e.y + e.h / 2).toBe(d.y + d.h / 2);
      expect(e.x + e.w).toBeLessThan(d.x);
      const label = g.labels.find((l) => l.to === exit)!;
      expect(label.y + label.h / 2).toBe(d.y + d.h / 2);
      expect(label.h).toBe(FLOW.labelH);
    }
  });
});
