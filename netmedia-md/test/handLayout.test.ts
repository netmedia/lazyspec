// Hand layout of the editorial canvas (diagram/canvas/handLayout.ts, handActions.ts): what each gesture writes into the fence, that the
// preview and the written fence agree, and that edits keep the 0.5 px grid. No DOM: the layout core runs in node.
import { describe, it, expect } from 'vitest';
import { FLOW, FLOW_METRICS, readOverrides } from '../src/shared/diagramContract';
import { applyChange, ghosts, handScene } from '../src/webview/diagram/canvas/handLayout';
import { clearHandLayout, clearRoute, hasHandLayout, pruneHandLayout } from '../src/webview/diagram/canvas/handActions';
import { layoutFlowchart } from '../src/webview/preview/flowScene';
import { flowInputFromSource } from '../src/webview/preview/flowInput';
import { parseFlowchart } from '../src/webview/diagram/model/parse';
import { applyGraph } from '../src/webview/diagram/model/patch';
import { removeNode } from '../src/webview/diagram/model/ops';
import { overrideLines, writeOverrides, emptyOverrides } from '../src/shared/diagramContract';

const chart = 'flowchart TD\n  a("Start") --> b{"Is it ready to start?"}\n  b -->|No| c["Ask for details"]\n  b -->|Yes| d["Build it"]\n  d --> e["Done"]\n  class b ask\n  %% guide-link d #build';
const hs = () => handScene(chart)!;
const write = (change: Parameters<typeof applyChange>[2], source = chart) => writeOverrides(source, applyChange(readOverrides(source), handScene(source)!, change));

describe('hand layout gestures', () => {
  it('writes a dragged node as a move on the 0.5 px grid, and an offset near the automatic place as no move', () => {
    const moved = write({ kind: 'move', ids: new Set(['d']), delta: { x: 20.3, y: 31.8 } });
    expect(readOverrides(moved).move.get('d')).toEqual({ dx: 20.5, dy: 32 });
    expect(moved).toMatch(/^ {2}%% md-layout move d 20.5 32\n {2}%% guide-link d #build$/m); // before the guide-link line
    expect(readOverrides(write({ kind: 'move', ids: new Set(['d']), delta: { x: 2, y: -3 } })).move.size).toBe(0); // magnet to the automatic place
  });

  it('lengthens a vertical link by the drag, never below the visible-line minimum', () => {
    const long = write({ kind: 'bend', from: 'd', to: 'e', start: { x: 0, y: 0 }, at: { x: 0, y: 24 } });
    expect(readOverrides(long).gap.get('d>e')).toBe(24);
    const s = handScene(long)!, auto = hs();
    const room = (g: typeof s, id: string, below: string) => g.scene.items.find((i) => i.id === below)!.cy - g.scene.items.find((i) => i.id === below)!.h / 2
      - (g.scene.items.find((i) => i.id === id)!.cy + g.scene.items.find((i) => i.id === id)!.h / 2);
    expect(room(s, 'd', 'e') - room(auto, 'd', 'e')).toBe(24);
    const short = write({ kind: 'bend', from: 'd', to: 'e', start: { x: 0, y: 0 }, at: { x: 0, y: -500 } });
    expect(room(handScene(short)!, 'd', 'e')).toBe(FLOW.minLink);
  });

  it('takes a side exit dragged past its decision to the other side, and back again removes the line', () => {
    const exit = hs().scene.items.find((i) => i.id === 'c')!, decision = hs().scene.items.find((i) => i.id === 'b')!;
    const crossed = write({ kind: 'move', ids: new Set(['c']), delta: { x: decision.cx - exit.cx + 30, y: 0 } });
    expect(readOverrides(crossed).side.get('c')).toBe('right');
    expect(handScene(crossed)!.scene.items.find((i) => i.id === 'c')!.cx).toBeGreaterThan(decision.cx);
    const back = handScene(crossed)!.scene;
    const there = back.items.find((i) => i.id === 'c')!;
    const home = write({ kind: 'move', ids: new Set(['c']), delta: { x: back.items.find((i) => i.id === 'b')!.cx - there.cx - 30, y: 0 } }, crossed);
    expect(readOverrides(home).side.size).toBe(0);
  });

  it('pulls a straight link sideways into a route, moves its corner onto a neighbour axis, and drops a corner dragged onto the line', () => {
    const b = hs().scene.items.find((i) => i.id === 'a')!;
    const routed = write({ kind: 'bend', from: 'a', to: 'b', start: { x: b.cx, y: b.cy }, at: { x: b.cx + 70, y: b.cy } });
    const route = readOverrides(routed).route.get('a>b')!;
    expect(route).toHaveLength(4);
    expect(new Set(route.flat().map((n) => n * 2 % 1))).toEqual(new Set([0])); // 0.5 px grid
    const s = handScene(routed)!;
    const dragged = write({ kind: 'corner', from: 'a', to: 'b', index: 1, at: { x: route[1][0] - s.scene.originX + 2, y: route[1][1] - s.scene.originY + 30 } }, routed);
    expect(readOverrides(dragged).route.get('a>b')![1][1]).toBeGreaterThan(route[1][1]);
    const line = write({ kind: 'corner', from: 'a', to: 'b', index: 1, at: { x: route[0][0] - s.scene.originX, y: route[0][1] - s.scene.originY } }, routed);
    expect(readOverrides(line).route.get('a>b')).toHaveLength(3);
    expect(hasHandLayout(clearRoute(routed, 'a', 'b'))).toBe(false);
  });

  it('previews exactly what the written fence draws', () => {
    const change = { kind: 'move' as const, ids: new Set(['e']), delta: { x: 40, y: 14 } };
    const next = handScene(write(change))!;
    const g = ghosts(hs(), next);
    const e = next.scene.items.find((i) => i.id === 'e')!;
    expect(g.boxes).toHaveLength(1);
    expect(g.boxes[0].left + (g.boxes[0].right - g.boxes[0].left) / 2).toBeCloseTo(e.cx + next.scene.originX - hs().scene.originX, 5);
    expect(g.path).toMatch(/^M/);
  });
});

describe('hand layout in the fence', () => {
  it('survives a canvas edit of the chart, and lines of a removed step go with it', () => {
    const source = write({ kind: 'bend', from: 'd', to: 'e', start: { x: 0, y: 0 }, at: { x: 0, y: 20 } });
    const gap = write({ kind: 'move', ids: new Set(['d']), delta: { x: 20, y: 0 } }, source);
    const parsed = parseFlowchart(gap);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(applyGraph(gap, parsed.graph, parsed.graph)).toBe(gap);
    const after = removeNode(parsed.graph, 'e');
    const text = applyGraph(gap, parsed.graph, after);
    expect(text).toContain('md-layout gap d e 20'); // applyGraph keeps the comment; the editor prunes it
    const pruned = pruneHandLayout(text, new Set(after.nodes.map((n) => n.id)), new Set(after.edges.map((e) => e.from + '>' + e.to)));
    expect(pruned).not.toContain('gap d e');
    expect(pruned).toContain('md-layout move d 20 0');
    expect(hasHandLayout(clearHandLayout(pruned))).toBe(false);
    expect(clearHandLayout(chart)).toBe(chart);
  });

  it('draws the same with the hand layout read from the fence as the core does with the parsed overrides', () => {
    const fence = write({ kind: 'move', ids: new Set(['b']), delta: { x: 12, y: 0 } });
    const input = flowInputFromSource(fence);
    expect(typeof input).not.toBe('string');
    const scene = layoutFlowchart(input as Exclude<typeof input, string>, FLOW_METRICS.article, readOverrides(fence));
    expect(typeof scene).not.toBe('string');
    expect(handScene(fence)!.scene.width).toBe((scene as { width: number }).width);
  });

  it('draws a fence with a huge override as if it had none, and the phone image never reads the lines', () => {
    const huge = chart + '\n  %% md-layout gap a b 4000\n  %% md-layout gap b d 4000\n  %% md-layout gap d e 4000';
    const input = flowInputFromSource(huge) as Exclude<ReturnType<typeof flowInputFromSource>, string>;
    const scene = layoutFlowchart(input, FLOW_METRICS.article, readOverrides(huge)) as { height: number };
    const plain = layoutFlowchart(input, FLOW_METRICS.article) as { height: number };
    expect(scene.height).toBe(plain.height);
    expect(scene.height).toBeLessThan(FLOW.layoutMax);
    const moved = chart + '\n  %% md-layout move d 40 0';
    const phone = layoutFlowchart(flowInputFromSource(moved) as Exclude<ReturnType<typeof flowInputFromSource>, string>, FLOW_METRICS.phone, readOverrides(moved)) as { width: number };
    expect(phone.width).toBeLessThanOrEqual(300);
  });
});

describe('what the canvas writes reads back', () => {
  const ids = (names: string[]) => `flowchart TD\n  ${names[0]}("Start") --> ${names[1]}{"Is it ready?"}\n  ${names[1]} -->|No| ${names[2]}["Ask"]\n  ${names[1]} -->|Yes| ${names[3]}["Build"]\n  ${names[3]} --> ${names[4]}["Done"]\n  class ${names[1]} ask`;

  it('every kind of line the gestures write reads back to the same overrides, whatever the line breaks', () => {
    let source = chart;
    const changes = [
      { kind: 'move' as const, ids: new Set(['d']), delta: { x: 20.25, y: -31.75 } },
      { kind: 'bend' as const, from: 'd', to: 'e', start: { x: 0, y: 0 }, at: { x: 0, y: 17.5 } },
      { kind: 'bend' as const, from: 'a', to: 'b', start: { x: 0, y: 0 }, at: { x: 77.3, y: 0 } },
      { kind: 'bend' as const, from: 'b', to: 'c', start: { x: 0, y: 0 }, at: { x: -33, y: 0 } },
    ];
    for (const change of changes) {
      const o = applyChange(readOverrides(source), handScene(source)!, change);
      source = writeOverrides(source, o);
      expect(readOverrides(source)).toEqual(o);
    }
    const flip = write({ kind: 'move', ids: new Set(['c']), delta: { x: 400, y: 0 } }, source);
    expect(readOverrides(flip).side.get('c')).toBe('right');
    for (const eol of ['\r\n', '\r', '\u2028', '\u0085']) {
      const odd = flip.replaceAll('\n', eol);
      expect(readOverrides(odd)).toEqual(readOverrides(flip));
      expect(readOverrides(writeOverrides(odd, readOverrides(odd)))).toEqual(readOverrides(flip));
      expect(writeOverrides(odd, emptyOverrides())).not.toMatch(/md-layout/);
    }
  });

  it('writes no line for an id the readers would ignore, and gives such a chart no gestures', () => {
    for (const names of [['a.b', 'b', 'c', 'd', 'e'], ['a', 'b-b', 'c', 'd', 'e'], ['a', 'b', 'Čvor', 'd', 'e'], ['a', 'b', 'c', 'd', 'x'.repeat(81)]]) {
      const source = ids(names);
      const bad = names.filter((n) => !/^[\w-]{1,80}$/.test(n));
      const o = emptyOverrides();
      for (const n of names) o.move.set(n, { dx: 10, dy: 0 });
      const lines = overrideLines(o).join('\n');
      for (const n of bad) expect(lines).not.toContain(' ' + n + ' ');
      if (bad.length) expect(handScene(source)).toBeNull();
    }
    expect(handScene(ids(['a', 'b-b', 'c', 'd', 'e']))).not.toBeNull(); // a hyphen is a valid id
    expect(handScene(ids(['a', 'b', 'c', 'd', 'e']))).not.toBeNull();
  });

  it('keeps a far drag inside the numbers both readers accept', () => {
    const far = write({ kind: 'move', ids: new Set(['d']), delta: { x: 1e6, y: -1e6 } });
    const move = readOverrides(far).move.get('d')!;
    expect(Math.abs(move.dx)).toBeLessThanOrEqual(4000);
    expect(Math.abs(move.dy)).toBeLessThanOrEqual(4000);
    const longer = write({ kind: 'bend', from: 'd', to: 'e', start: { x: 0, y: 0 }, at: { x: 0, y: 1e6 } });
    expect(readOverrides(longer).gap.get('d>e')).toBe(2000);
    const routed = write({ kind: 'bend', from: 'a', to: 'b', start: { x: 0, y: 0 }, at: { x: 1e6, y: 0 } });
    expect(readOverrides(routed).route.get('a>b')?.flat().every((n) => Math.abs(n) <= 4000)).toBe(true);
  });
});
