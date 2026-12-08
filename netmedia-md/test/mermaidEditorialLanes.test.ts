// Lane diagrams: step text, shared columns and the drawing of a two-lane chart (Mermaid-shaped SVG built by hand; width = 7px per character).
import { describe, it, expect, beforeAll } from 'vitest';
import { assignColumns, laneOrder, parseStepText } from '../src/webview/preview/mermaidEditorialLaneModel';
import { layoutLaneChart } from '../src/webview/preview/mermaidEditorialLanes';

describe('parseStepText', () => {
  it('reads number, title and subtitle', () => {
    expect(parseStepText(['3', 'Intro', 'double opt-in'])).toEqual({ number: '3', title: 'Intro', sub: 'double opt-in' });
  });
  it('allows a step without number or subtitle', () => {
    expect(parseStepText(['We confirm'])).toEqual({ number: null, title: 'We confirm', sub: '' });
    expect(parseStepText(['Join call', 'optional'])).toEqual({ number: null, title: 'Join call', sub: 'optional' });
  });
  it('keeps a lone number as the title and joins extra rows into the subtitle', () => {
    expect(parseStepText(['7'])).toEqual({ number: null, title: '7', sub: '' });
    expect(parseStepText(['1', 'Spot', 'a likely', 'fit'])?.sub).toBe('a likely fit');
  });
  it('rejects a label without text', () => {
    expect(parseStepText(['', '  '])).toBeNull();
  });
});

describe('laneOrder', () => {
  it('lists subgraph ids in source order', () => {
    expect(laneOrder('flowchart LR\n  subgraph partner["Partner"]\n  end\n  subgraph netmedia [Netmedia]\n  end')).toEqual(['partner', 'netmedia']);
  });
});

describe('assignColumns', () => {
  // the partner-intro chart: 1 2 3 join . back / . . confirm 4 5 6
  const steps = [['p1', 0], ['p2', 0], ['p3', 0], ['join', 0], ['back', 0], ['confirm', 1], ['n4', 1], ['n5', 1], ['n6', 1]].map(([id, lane]) => ({ id: id as string, lane: lane as number }));
  const edges = [['p1', 'p2'], ['p2', 'p3'], ['p3', 'join'], ['join', 'back'], ['confirm', 'n4'], ['n4', 'n5'], ['n5', 'n6'], ['p3', 'confirm'], ['join', 'n4'], ['n6', 'back']]
    .map(([from, to]) => ({ from, to }));

  it('puts steps joined across lanes in one column and leaves empty columns', () => {
    const col = assignColumns(steps, edges)!;
    expect(['p1', 'p2', 'p3', 'join', 'back'].map((id) => col.get(id))).toEqual([0, 1, 2, 3, 5]);
    expect(['confirm', 'n4', 'n5', 'n6'].map((id) => col.get(id))).toEqual([2, 3, 4, 5]);
  });
  it('is independent of edge order', () => {
    expect(assignColumns(steps, [...edges].reverse())).toEqual(assignColumns(steps, edges));
  });
  it('rejects a cycle', () => {
    expect(assignColumns(steps, [...edges, { from: 'back', to: 'p1' }])).toBeNull();
  });
  it('rejects two steps of one lane in one column', () => {
    expect(assignColumns(steps, [...edges, { from: 'p2', to: 'confirm' }])).toBeNull();
  });
  it('rejects an edge to an unknown step', () => {
    expect(assignColumns(steps, [{ from: 'p1', to: 'nope' }])).toBeNull();
  });
});

const NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag: string, attrs: Record<string, string | number> = {}, ...kids: Element[]) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...kids);
  return el;
};
const label = (...rows: string[]) => svgEl('g', { class: 'label' }, svgEl('text', {}, ...rows.map((row) => { const t = svgEl('tspan', { class: 'row' }); t.textContent = row; return t; })));

/** Mermaid-shaped output for a lane chart: clusters, nodes (id, centre, rows, classes) and edges (from, to, dotted, arrow). */
function chart(lanes: [string, string][], nodes: [string, number, number, string[], string?][], edges: [string, string, boolean, boolean][], labelled = false): SVGSVGElement {
  const svg = svgEl('svg', { id: 'm' }) as SVGSVGElement;
  svg.append(svgEl('style'));
  svg.append(svgEl('g', { class: 'clusters' }, ...lanes.map(([id, title], i) => svgEl('g', { class: 'cluster', id: 'm-' + id },
    svgEl('rect', { x: 10, y: 10 + i * 200, width: 900, height: 150, style: 'stroke:#000' }),
    svgEl('g', { class: 'cluster-label' }, svgEl('g', {}, (() => { const t = svgEl('text'); t.textContent = title; return t; })()))))));
  svg.append(svgEl('g', { class: 'edgePaths', 'clip-path': 'url(#x)' }, ...edges.map(([a, b, dotted, arrow], i) => svgEl('path', {
    'data-id': 'L_' + a + '_' + b + '_0', class: 'flowchart-link edge-pattern-' + (dotted ? 'dotted' : 'solid'), d: 'M0,0', ...(arrow ? { 'marker-end': 'url(#e)' } : {}), id: 'e' + i }))));
  svg.append(svgEl('g', { class: 'edgeLabels' }, ...(labelled ? [(() => { const g = svgEl('g', { class: 'edgeLabel' }); g.textContent = 'why'; return g; })()] : [])));
  svg.append(svgEl('g', { class: 'nodes' }, ...nodes.map(([id, x, y, rows, cls = '']) => svgEl('g', { class: 'node default ' + cls, id: 'm-flowchart-' + id + '-0', transform: 'translate(' + x + ', ' + y + ')' },
    svgEl('circle', { class: 'basic label-container', r: 40 }), label(...rows)))));
  return svg;
}

const SOURCE = 'flowchart LR\n subgraph top["Top"]\n end\n subgraph low["Low"]\n end';
const attr = (svg: Element, sel: string, name: string) => svg.querySelector(sel)?.getAttribute(name);
const centre = (svg: Element, id: string) => /translate\(([\d.-]+), ([\d.-]+)\)/.exec(attr(svg, '[id^="m-flowchart-' + id + '-"]', 'transform') ?? '')!.slice(1).map(Number);
const small = () => chart([['top', 'Top'], ['low', 'Low']],
  [['a', 100, 80, ['1', 'Spot', 'a likely fit'], 'ask'], ['b', 300, 80, ['Join', 'optional']], ['c', 500, 280, ['Confirm']], ['d', 700, 280, ['2', 'Next']]],
  [['a', 'b', true, true], ['a', 'c', false, true], ['c', 'd', false, true], ['b', 'd', true, false]]);

describe('layoutLaneChart', () => {
  beforeAll(() => {
    Object.defineProperty(window.SVGElement.prototype, 'getComputedTextLength', { configurable: true, value() { return (this.textContent ?? '').length * 7; } });
  });

  it('draws two panels, shared columns and one line per lane', () => {
    const svg = small();
    expect(layoutLaneChart(svg, SOURCE, false)).toBe(true);
    const [ax, ay] = centre(svg, 'a'), [cx, cy] = centre(svg, 'c'), [bx] = centre(svg, 'b'), [dx] = centre(svg, 'd');
    expect(cx).toBe(ax); // a step joined across lanes sits under or over its partner
    expect(dx).toBe(bx);
    expect(bx).toBeGreaterThan(ax);
    expect(cy).toBeGreaterThan(ay);
    expect(centre(svg, 'b')[1]).toBe(ay); // one line per lane
    expect(svg.querySelectorAll('rect.lane-panel')).toHaveLength(2);
    expect(attr(svg, '#m-top rect', 'rx')).toBe('16');
    expect(svg.querySelector('.edgePaths')?.hasAttribute('clip-path')).toBe(false);
    expect(svg.querySelector('style')?.textContent).toContain('#m .node.lane-step');
  });

  it('marks the accent step, the optional step (only dashed edges in) and the unnumbered ring', () => {
    const svg = small();
    layoutLaneChart(svg, SOURCE, false);
    const classes = (id: string) => attr(svg, '[id^="m-flowchart-' + id + '-"]', 'class');
    expect(classes('a')).toContain('lane-hot');
    expect(classes('b')).toContain('lane-optional');
    expect(classes('c')).toContain('lane-end');
    expect(classes('d')).not.toMatch(/lane-end|lane-optional/);
    expect(attr(svg, '[id^="m-flowchart-c-"] circle', 'r')).toBe('6');
    expect(attr(svg, '[id^="m-flowchart-a-"] circle', 'r')).toBe('17');
  });

  it('draws arrows only on edges that carry one, vertical, and the accent colour on the red step\'s solid edge', () => {
    const svg = small();
    layoutLaneChart(svg, SOURCE, true);
    const edge = (from: string, to: string) => svg.querySelector('path[data-id="L_' + from + '_' + to + '_0"]')!;
    expect(edge('a', 'c').getAttribute('class')).toBe('lane-edge lane-hot');
    expect(edge('a', 'b').getAttribute('class')).toBe('lane-edge lane-dashed');
    expect(edge('a', 'c').getAttribute('d')).toMatch(/^M[\d.]+,[\d.]+V[\d.]+$/);
    expect(edge('a', 'c').nextElementSibling?.getAttribute('class')).toBe('lane-arrow lane-hot');
    expect(svg.querySelectorAll('path.lane-arrow')).toHaveLength(1); // c to d stays in one lane (no head); b to d is dashed without a head
    expect(edge('c', 'd').hasAttribute('marker-end')).toBe(false);
  });

  it('writes the dark palette for the dark image', () => {
    const light = small(), dark = small();
    layoutLaneChart(light, SOURCE, false);
    layoutLaneChart(dark, SOURCE, true);
    expect(light.querySelector('style')?.textContent).toContain('#f4f1e8');
    expect(dark.querySelector('style')?.textContent).toContain('#25282d');
  });

  it('draws the phone form: panels side by side, steps on shared rows, a sideways arrow between lanes, 300px wide', () => {
    const svg = small();
    expect(layoutLaneChart(svg, SOURCE, false, true)).toBe(true);
    const [ax, ay] = centre(svg, 'a'), [cx, cy] = centre(svg, 'c'), [bx, by] = centre(svg, 'b'), [dx, dy] = centre(svg, 'd');
    expect([cy, dy]).toEqual([ay, by]); // a step joined across lanes sits in the same row
    expect(by).toBeGreaterThan(ay);
    expect([bx, dx]).toEqual([ax, cx]); // one track per lane, top to bottom
    expect(cx).toBeGreaterThan(ax);
    const [left, right] = [...svg.querySelectorAll('rect.lane-panel')].map((rect) => [Number(rect.getAttribute('x')), Number(rect.getAttribute('width'))]);
    expect(left[0] + left[1]).toBeLessThan(right[0]); // panels side by side with a gap
    expect(svg.getAttribute('width')).toBe('300');
    expect(svg.getAttribute('viewBox')).toMatch(/^-4 -4 300 /);
    const edge = (from: string, to: string) => svg.querySelector('path[data-id="L_' + from + '_' + to + '_0"]')!;
    expect(edge('a', 'c').getAttribute('d')).toMatch(/^M[\d.]+,[\d.]+H[\d.]+$/); // between lanes: horizontal
    expect(edge('a', 'b').getAttribute('d')).toMatch(/^M[\d.]+,[\d.]+V[\d.]+$/); // inside a lane: vertical
    expect(attr(svg, '[id^="m-flowchart-a-"] text.lane-title', 'style')).toBe('text-anchor:end'); // labels on the outer side
    expect(attr(svg, '[id^="m-flowchart-c-"] text.lane-title', 'style')).toBe('text-anchor:start');
  });

  it('draws the phone form for the charts the article form accepts, and refuses the same ones', () => {
    expect(layoutLaneChart(chart([['top', 'Top']], [['a', 100, 80, ['A']], ['b', 300, 80, ['B']]], [['a', 'b', false, true]]), 'flowchart LR\n subgraph top\n end', false, true)).toBe(false);
  });

  it('keeps the drawing untouched when the chart is not a two-lane step chart', () => {
    const cases: [string, SVGSVGElement][] = [
      ['one lane', chart([['top', 'Top']], [['a', 100, 80, ['A']], ['b', 300, 80, ['B']]], [['a', 'b', false, true]])],
      ['edge label', chart([['top', 'Top'], ['low', 'Low']], [['a', 100, 80, ['A']], ['b', 100, 280, ['B']]], [['a', 'b', false, true]], true)],
      ['two steps in one column', chart([['top', 'Top'], ['low', 'Low']], [['a', 100, 80, ['A']], ['b', 300, 80, ['B']], ['c', 300, 280, ['C']]], [['a', 'c', false, true], ['b', 'c', false, true]])],
    ];
    for (const [name, svg] of cases) {
      const before = svg.outerHTML;
      expect(layoutLaneChart(svg, name === 'one lane' ? 'flowchart LR\n subgraph top\n end' : SOURCE, false), name).toBe(false);
      expect(svg.outerHTML, name).toBe(before);
    }
  });
});
