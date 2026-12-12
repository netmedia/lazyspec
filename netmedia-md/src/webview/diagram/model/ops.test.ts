// Tests for the pure graph ops: each op, the Yes/No decision rule, no-ops on unknown ids, and input purity (deep-frozen).
import { describe, expect, it } from 'vitest';
import {
  addLane, addStepAfter, connect, insertBetween, removeEdge, removeNode, renameLane, setDirection, setEdgeKind, setEdgeLabel, setLabel, setLane, setShape,
} from './ops';
import type { GEdge, GLane, GNode, Graph } from './types';
import { parseFlowchart } from './parse';
import { applyGraph } from './patch';

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as object)) deepFreeze(v);
  }
  return o;
}

const node = (id: string, shape = 'rect', lane: string | null = null): GNode => ({ id, label: id, shape, syntax: 'classic', lane, implicit: false, line: 1 });
const edge = (key: string, from: string, to: string, label = ''): GEdge => ({ key, from, to, label, kind: 'arrow', line: 2 });
const lane = (id: string): GLane => ({ id, label: id, parent: null, dir: null, line: 3, endLine: 4 });

function graph(p: Partial<Graph> = {}): Graph {
  return deepFreeze({
    keyword: 'flowchart', dir: 'TD', headerLine: 0, nodes: [], edges: [], lanes: [], raw: [], indent: '    ', eol: '\n', ...p,
  });
}

describe('addStepAfter', () => {
  it('adds a node and an edge from the source, inheriting its lane', () => {
    const g = graph({ nodes: [node('a', 'rect', 'l')], lanes: [lane('l')] });
    const r = addStepAfter(g, 'a', 'rect');
    expect(r.select).toBe('new_step');
    expect(r.graph.nodes[1]).toMatchObject({ id: 'new_step', label: 'New step', syntax: 'classic', implicit: false, line: null, lane: 'l' });
    expect(r.graph.edges).toEqual([{ key: 'new:1', from: 'a', to: 'new_step', label: '', kind: 'arrow', line: null }]);
    expect(g.nodes).toHaveLength(1);
  });
  it('adds a free node with null fromId', () => {
    const r = addStepAfter(graph(), null, 'rect', 'Start');
    expect(r.graph.nodes[0]).toMatchObject({ id: 'start', lane: null });
    expect(r.graph.edges).toHaveLength(0);
  });
  it('id avoids node and lane ids', () => {
    const g = graph({ nodes: [node('new_step')], lanes: [lane('new_step_2')] });
    expect(addStepAfter(g, null, 'rect').select).toBe('new_step_3');
  });
  it('labels decision branches Yes, then No, then empty', () => {
    let g = graph({ nodes: [node('d', 'diam')] });
    g = addStepAfter(g, 'd', 'rect', 'One').graph;
    g = addStepAfter(g, 'd', 'rect', 'Two').graph;
    g = addStepAfter(g, 'd', 'rect', 'Three').graph;
    expect(g.edges.map((e) => e.label)).toEqual(['Yes', 'No', '']);
  });
  it('skips Yes when already used (case-insensitive) and No when taken', () => {
    const g = graph({ nodes: [node('d', 'diamond'), node('a'), node('b')], edges: [edge('L1:0', 'd', 'a', 'yes')] });
    expect(addStepAfter(g, 'd', 'rect').graph.edges[1].label).toBe('No');
    const g2 = graph({ nodes: [node('d', 'question'), node('a')], edges: [edge('L1:0', 'd', 'a', 'NO')] });
    expect(addStepAfter(g2, 'd', 'rect').graph.edges[1].label).toBe('Yes');
  });
  it('unknown source returns the input graph', () => {
    const g = graph({ nodes: [node('a')] });
    const r = addStepAfter(g, 'zzz', 'rect');
    expect(r.graph).toBe(g);
    expect(r.select).toBeUndefined();
  });
  it('new edge keys are unique', () => {
    const g = graph({ nodes: [node('a')], edges: [edge('new:4', 'a', 'a')] });
    expect(addStepAfter(g, 'a', 'rect').graph.edges[1].key).toBe('new:5');
  });
});

describe('connect', () => {
  const g = graph({ nodes: [node('a'), node('b')] });
  it('adds an edge and selects its key', () => {
    const r = connect(g, 'a', 'b', 'go');
    expect(r.graph.edges).toEqual([{ key: 'new:1', from: 'a', to: 'b', label: 'go', kind: 'arrow', line: null }]);
    expect(r.select).toBe('new:1');
  });
  it('allows self-loops and ignores duplicates and unknown ids', () => {
    const c = connect(g, 'a', 'b').graph;
    expect(connect(c, 'a', 'b').graph).toBe(c);
    expect(connect(g, 'a', 'a').graph.edges[0]).toMatchObject({ from: 'a', to: 'a' });
    expect(connect(g, 'a', 'q').graph).toBe(g);
    expect(connect(g, 'a', 'q').select).toBeUndefined();
  });
  it('allows the reverse edge', () => {
    const c = connect(g, 'a', 'b').graph;
    expect(connect(c, 'b', 'a').graph.edges).toHaveLength(2);
  });
});

describe('remove', () => {
  const g = graph({ nodes: [node('a'), node('b'), node('c')], edges: [edge('L1:0', 'a', 'b'), edge('L2:0', 'b', 'c'), edge('L3:0', 'a', 'c')] });
  it('removeNode drops the node and its edges', () => {
    const r = removeNode(g, 'b');
    expect(r.nodes.map((n) => n.id)).toEqual(['a', 'c']);
    expect(r.edges.map((e) => e.key)).toEqual(['L3:0']);
  });
  it('removeEdge drops one edge', () => {
    expect(removeEdge(g, 'L2:0').edges.map((e) => e.key)).toEqual(['L1:0', 'L3:0']);
  });
  it('unknown ids return the input', () => {
    expect(removeNode(g, 'zz')).toBe(g);
    expect(removeEdge(g, 'zz')).toBe(g);
  });
});

describe('node and edge setters', () => {
  const g = graph({ nodes: [node('a'), node('b')], edges: [edge('L1:0', 'a', 'b')], lanes: [lane('l')] });
  it('setLabel', () => {
    expect(setLabel(g, 'a', 'Hi').nodes[0].label).toBe('Hi');
    expect(setLabel(g, 'zz', 'Hi')).toBe(g);
  });
  it('setShape leaves syntax alone', () => {
    const at = graph({ nodes: [{ ...node('a'), syntax: 'at' }] });
    const r = setShape(at, 'a', 'diam');
    expect(r.nodes[0]).toMatchObject({ shape: 'diam', syntax: 'at' });
    expect(setShape(g, 'zz', 'diam')).toBe(g);
  });
  it('setLane requires an existing lane or null', () => {
    expect(setLane(g, 'a', 'l').nodes[0].lane).toBe('l');
    expect(setLane(setLane(g, 'a', 'l'), 'a', null).nodes[0].lane).toBeNull();
    expect(setLane(g, 'a', 'nope')).toBe(g);
    expect(setLane(g, 'zz', 'l')).toBe(g);
  });
  it('setEdgeLabel and setEdgeKind', () => {
    expect(setEdgeLabel(g, 'L1:0', 'x').edges[0].label).toBe('x');
    expect(setEdgeKind(g, 'L1:0', 'dotted').edges[0].kind).toBe('dotted');
    expect(setEdgeLabel(g, 'zz', 'x')).toBe(g);
    expect(setEdgeKind(g, 'zz', 'thick')).toBe(g);
  });
});

describe('lanes and direction', () => {
  const g = graph({ nodes: [node('start')], lanes: [lane('l')] });
  it('addLane makes a unique id with null lines', () => {
    const r = addLane(g, 'Start');
    expect(r.select).toBe('start_2');
    expect(r.graph.lanes[1]).toEqual({ id: 'start_2', label: 'Start', parent: null, dir: null, line: null, endLine: null });
  });
  it('addLane with parent', () => {
    expect(addLane(g, 'Inner', 'l').graph.lanes[1].parent).toBe('l');
    expect(addLane(g, 'Inner', 'nope').graph).toBe(g);
  });
  it('renameLane', () => {
    expect(renameLane(g, 'l', 'Team').lanes[0].label).toBe('Team');
    expect(renameLane(g, 'zz', 'Team')).toBe(g);
  });
  it('setDirection', () => {
    expect(setDirection(g, 'LR').dir).toBe('LR');
    expect(g.dir).toBe('TD');
  });
});

describe('addStepAfter edge label', () => {
  it('uses an explicit link label (a "No" handle) instead of the Yes-first rule', () => {
    const g = graph({ nodes: [node('q', 'diam')] });
    expect(addStepAfter(g, 'q', 'rect', 'New step', 'No').graph.edges[0].label).toBe('No');
    expect(addStepAfter(g, 'q', 'rect').graph.edges[0].label).toBe('Yes');
  });
});

describe('insertBetween', () => {
  it('splits a link: from → new keeps label and style, new → to is a plain arrow', () => {
    const g = graph({
      nodes: [node('a', 'rect', 'l'), node('b')], lanes: [lane('l')],
      edges: [{ ...edge('L2:0', 'a', 'b', 'ok'), kind: 'dotted' }, edge('new:4', 'b', 'a')],
    });
    const r = insertBetween(g, 'L2:0', 'diam', 'Check');
    expect(r.select).toBe('check');
    expect(r.graph.nodes.find((n) => n.id === 'check')).toMatchObject({ shape: 'diam', lane: 'l', label: 'Check' });
    expect(r.graph.edges.map((e) => [e.key, e.from, e.to, e.label, e.kind])).toEqual([
      ['new:4', 'b', 'a', '', 'arrow'],
      ['new:5', 'a', 'check', 'ok', 'dotted'],
      ['new:6', 'check', 'b', '', 'arrow'],
    ]);
    expect(g.edges).toHaveLength(2);
  });
  it('unknown link: unchanged graph', () => {
    const g = graph({ nodes: [node('a')] });
    expect(insertBetween(g, 'nope', 'rect').graph).toBe(g);
  });
  it('round-trips through patch: the split line keeps only its declaration, one node line and two link lines are added', () => {
    const text = 'flowchart TD\n    a["A"] --> b["B"]\n    b -->|Yes| c["C"]';
    const p = parseFlowchart(text);
    if (!p.ok) throw new Error(p.reason);
    const key = p.graph.edges.find((e) => e.from === 'b')!.key;
    const out = applyGraph(text, p.graph, insertBetween(p.graph, key, 'rect').graph);
    // new top-level nodes go before the first link line; new links after the last one (patch.ts placement)
    expect(out.split('\n')).toEqual([
      'flowchart TD', '    new_step["New step"]', '    a["A"] --> b["B"]', '    c["C"]', '    b -->|Yes| new_step', '    new_step --> c',
    ]);
    const q = parseFlowchart(out);
    expect(q.ok && q.graph.edges.map((e) => `${e.from}>${e.to}`).sort()).toEqual(['a>b', 'b>new_step', 'new_step>c']);
  });
});
