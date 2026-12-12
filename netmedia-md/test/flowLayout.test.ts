// The flowchart layout core against the Guide renderer's golden geometry (test/fixtures/diagram-parity/guide.json): no DOM, no browser.
// Text widths come from the shared Inter table, so the TypeScript port must equal PHP r4 to the pixel for every chart without overrides.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FLOW, FLOW_METRICS, checkOverrides, compareGeometry, readOverrides, type FlowGeometry } from '../src/shared/diagramContract';
import { flowInputFromSource } from '../src/webview/preview/flowInput';
import { layoutFlowchart } from '../src/webview/preview/flowScene';
import { sceneGeometry } from '../src/webview/preview/flowSceneGeometry';
import { num, phpRound } from '../src/webview/preview/flowTypes';
import { textWidth } from '../src/webview/preview/flowMetrics';
import { wrapBalanced } from '../src/webview/preview/flowWrap';
import { flowSvg } from '../src/webview/preview/flowSvg';
import { drawEditorialFlowchart } from '../src/webview/preview/flowRender';
import { parseFlowchart } from '../src/webview/diagram/model/parse';
import { applyGraph } from '../src/webview/diagram/model/patch';
import { addStepAfter, setLabel } from '../src/webview/diagram/model/ops';
import { nodeElements } from '../src/webview/diagram/canvas/view';
import { bindEdges, edgeKeyOf } from '../src/webview/diagram/canvas/edges';

const golden = JSON.parse(readFileSync(join(__dirname, 'fixtures/diagram-parity/guide.json'), 'utf8')) as {
  charts: { name: string; source: string; overridesOf?: string; article: FlowGeometry & { unsupported?: string } }[];
};

function draw(source: string, phone = false) {
  const input = flowInputFromSource(source);
  if (typeof input === 'string') throw new Error(input);
  const scene = layoutFlowchart(input, FLOW_METRICS[phone ? 'phone' : 'article'], phone ? undefined : readOverrides(source));
  if (typeof scene === 'string') throw new Error(scene);
  return scene;
}

describe('flowchart layout core = Guide r5', () => {
  // Every golden chart, with and without `md-layout` lines (the variants carry theirs in the fence source).
  for (const chart of golden.charts.filter((c) => !c.article.unsupported)) {
    it(`${chart.name}: every node, link and label within 1 px`, () => {
      expect(compareGeometry(chart.article, sceneGeometry(draw(chart.source)), 1)).toEqual([]);
    });
    if (chart.overridesOf) {
      it(`${chart.name}: each override shows against the chart without them`, () => {
        const base = golden.charts.find((c) => c.name === chart.overridesOf)!;
        expect(checkOverrides(sceneGeometry(draw(base.source)), sceneGeometry(draw(chart.source)), readOverrides(chart.source))).toEqual([]);
      });
    }
  }

  it('shows the spine rules: one axis, 1.5:1 diamonds sized to their text, exits centred on their decision, 28 / 52 px links', () => {
    const scene = draw(golden.charts[0].source);
    const item = (id: string) => scene.items.find((i) => i.id === id)!;
    const spine = ['talk', 'fit', 'review', 'plan', 'build', 'decide', 'ongoing'].map(item);
    expect(new Set(spine.filter((i) => !i.diamond).map((i) => i.cx))).toEqual(new Set([spine[0].cx]));
    expect(new Set(spine.filter((i) => !i.diamond).map((i) => i.w)).size).toBe(1);
    expect(item('fit').w / item('fit').h).toBeCloseTo(1.5, 0);
    expect(item('other').cy).toBe(item('fit').cy);
    expect(item('stop').cy).toBe(item('plan').cy);
    const gap = (a: string, b: string) => item(b).cy - item(b).h / 2 - (item(a).cy + item(a).h / 2);
    expect(gap('talk', 'fit')).toBe(28);
    expect(gap('fit', 'review')).toBe(52);
  });

  it('draws a chart without a spine as a fork, and the phone image inside 300 px', () => {
    const source = 'flowchart TD\n  a --> b\n  a --> c\n  b --> d\n  c --> d';
    const fork = draw(source);
    expect(fork.items.find((i) => i.id === 'b')!.cx).toBeLessThan(fork.items.find((i) => i.id === 'c')!.cx);
    expect(draw(golden.charts[0].source, true).width).toBeLessThanOrEqual(300);
  });

  it('leaves what it cannot draw to Mermaid, with a reason', () => {
    expect(flowInputFromSource('flowchart LR\n  a --> b')).toMatch(/top-down/);
    expect(flowInputFromSource('flowchart TD\n  a --> b\n  classDef x fill:#f00')).toMatch(/classDef/);
    expect(flowInputFromSource('flowchart TD\n  a((x)) --> b')).toMatch(/shape/);
    const skip = flowInputFromSource('flowchart TD\n  a --> b\n  b --> c\n  a --> c');
    expect(typeof skip).toBe('object');
    expect(layoutFlowchart(skip as Exclude<typeof skip, string>, FLOW_METRICS.article)).toMatch(/skips a row/);
  });
});

describe('number and text rules of the Guide image', () => {
  it('rounds halves away from zero and writes 0.5 px coordinates like PHP', () => {
    expect(phpRound(-3.5)).toBe(-4);
    expect(phpRound(2.5)).toBe(3);
    expect([num(12), num(12.26), num(-0.4), num(-0.25), num(0.5)]).toEqual(['12', '12.5', '-.5', '-.5', '.5']);
    expect(num(12.34, 0.1)).toBe('12.3');
  });

  it('measures with the shared table: kerning, weights and the fallback for an unknown character', () => {
    expect(textWidth('AV', 14)).toBeLessThan(textWidth('A', 14) + textWidth('V', 14));
    expect(textWidth('Clear place to start?', 14, 600)).toBeGreaterThan(textWidth('Clear place to start?', 14, 400));
    expect(textWidth('ก', 14)).toBeCloseTo(textWidth('n', 14), 6);
  });

  it('wraps balanced: fewest lines, narrowest widest line, no orphan word', () => {
    const width = (line: string) => line.length * 7;
    expect(wrapBalanced('Free first call, 30 minutes'.split(' '), width, 224)).toEqual(['Free first call, 30 minutes']);
    expect(wrapBalanced('one two three four five six seven eight'.split(' '), width, 100)).toEqual(['one two three', 'four five six', 'seven eight']);
  });
});

describe('editing keeps the drawing aligned', () => {
  const base = golden.charts[0].source;
  const edit = (source: string, op: (g: import('../src/webview/diagram/model/types').Graph) => import('../src/webview/diagram/model/types').Graph | { graph: import('../src/webview/diagram/model/types').Graph }) => {
    const parsed = parseFlowchart(source);
    if (!parsed.ok) throw new Error(parsed.reason);
    const r = op(parsed.graph);
    return applyGraph(source, parsed.graph, 'graph' in r ? r.graph : r);
  };
  const onGrid = (n: number) => Math.abs(n * 2 - Math.round(n * 2)) < 1e-9;

  function checkAligned(source: string) {
    const scene = draw(source);
    const axis = scene.items.find((i) => i.id === 'talk')!.cx;
    for (const i of scene.items.filter((x) => !x.exit && !x.diamond)) expect(i.cx).toBe(axis);
    for (const i of scene.items.filter((x) => x.diamond)) expect(i.cx).toBe(axis);
    for (const l of scene.links.filter((x) => x.side !== 0)) expect(l.to.cy).toBe(l.from.cy); // side boxes centred on their decision
    for (const i of scene.items) { expect(onGrid(i.cx)).toBe(true); expect(onGrid(i.cy)).toBe(true); }
    for (const e of sceneGeometry(scene).edges) {
      for (let k = 1; k < e.points.length; k++) expect(e.points[k][0] === e.points[k - 1][0] || e.points[k][1] === e.points[k - 1][1]).toBe(true);
    }
    return scene;
  }

  it('a rename that wraps a decision to more lines re-sizes it and moves everything below, still on the spine', () => {
    const before = checkAligned(base);
    const after = checkAligned(edit(base, (g) => setLabel(g, 'fit', 'Is there a clear place to start for both of us?')));
    const fit = (s: typeof before) => s.items.find((i) => i.id === 'fit')!;
    expect(fit(after).lines.length).toBeGreaterThan(fit(before).lines.length);
    expect(after.items.find((i) => i.id === 'ongoing')!.cy).toBeGreaterThan(before.items.find((i) => i.id === 'ongoing')!.cy);
  });

  it('a step added after the last one snaps into the spine under it', () => {
    const scene = checkAligned(edit(base, (g) => addStepAfter(g, 'ongoing', 'rect', 'New step')));
    const added = scene.items.find((i) => i.id === 'new_step')!;
    const last = scene.items.find((i) => i.id === 'ongoing')!;
    expect(added.cx).toBe(last.cx);
    expect(added.cy - added.h / 2 - (last.cy + last.h / 2)).toBe(28);
  });

  it('a step added after a decision hangs on the decision as a centred side box', () => {
    const scene = draw(edit(base, (g) => addStepAfter(g, 'decide', 'rect', 'Wrap up')));
    expect(scene.items.find((i) => i.id === 'wrap_up' || i.id === 'new_step')).toBeTruthy();
    expect(scene.links.filter((l) => l.from.id === 'decide').length).toBe(2);
  });
});

describe('the drawn SVG binds to the canvas like Mermaid output', () => {
  const source = golden.charts[0].source;
  const host = document.createElement('div');
  host.innerHTML = drawEditorialFlowchart(source, 'md-mermaid-7', false)!; // our own drawing, escaped by flowSvg()
  const svg = host.querySelector('svg')!;
  const graph = (parseFlowchart(source) as { ok: true; graph: import('../src/webview/diagram/model/types').Graph }).graph;

  it('has one g.node per step with its data-id, one path per link keyed like Mermaid, and a label per labelled link', () => {
    expect([...nodeElements(host).keys()].sort()).toEqual(graph.nodes.map((n) => n.id).sort());
    const edges = bindEdges(host, (id) => edgeKeyOf(id, graph), false);
    expect(edges.size).toBe(graph.edges.length);
    expect(host.querySelectorAll('.edgeLabel .label[data-id]').length).toBe(4);
    expect(svg.hasAttribute('data-md-editorial')).toBe(true);
    expect(svg.getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/);
  });

  it('scopes its stylesheet to the svg id and uses the contract tokens', () => {
    const css = svg.querySelector('style')!.textContent!;
    expect(css.split('}').filter(Boolean).every((rule) => rule.split('{')[0].split(',').every((sel) => sel.startsWith('#md-mermaid-7 ')))).toBe(true);
    expect(css).toContain('#333333'); // light ink
    expect(host.querySelector('marker')!.id).toBe('md-mermaid-7-a');
    const dark = document.createElement('div');
    dark.innerHTML = drawEditorialFlowchart(source, 'md-mermaid-8', true)!;
    expect(dark.querySelector('style')!.textContent).toContain('#f2f2f3');
  });

  it('escapes every label and refuses nothing it can draw', () => {
    const input = flowInputFromSource('flowchart TD\n  a["x <b>&amp; y</b>"] --> b["Fish & chips"]');
    expect(typeof input).toBe('object');
    const scene = layoutFlowchart(input as Exclude<typeof input, string>, FLOW_METRICS.article) as ReturnType<typeof draw>;
    const out = flowSvg(scene, { id: 'md-mermaid-9', dark: false });
    expect(out).not.toMatch(/<b>/);
    expect(out).toContain('&amp;');
    const el = document.createElement('div');
    el.innerHTML = out;
    expect(el.querySelectorAll('script, b').length).toBe(0);
  });
});
