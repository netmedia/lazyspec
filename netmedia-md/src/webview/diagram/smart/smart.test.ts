import { describe, expect, it } from 'vitest';
import { parseFlowchart } from '../model/parse';
import { applyGraph } from '../model/patch';
import type { Graph, OpResult } from '../model/types';
import { findIssues } from './checks';
import { findStep, suggest } from './command';

const SRC = [
  'flowchart LR',
  '    start([Order received]) --> check[Check stock]',
  '    check --> stock{In stock?}',
  '    stock -- yes --> pick[Pick & pack] --> ship[Ship goods] --> inv[Send invoice]',
  '    stock -- no --> back[Backorder] --> check',
  '    inv --> paid{Paid?}',
  '    paid -- yes --> done([Close order])',
  '    paid -- no --> remind[Send reminder] --> inv',
].join('\n');

const graph = (src = SRC): Graph => {
  const r = parseFlowchart(src);
  if (!r.ok) throw new Error(r.reason);
  return r.graph;
};
const run = (g: Graph, input: string, sel: string | null = null) => {
  const s = suggest(g, input, sel)[0];
  const r = s.run(g);
  const after = 'graph' in r ? (r as OpResult).graph : (r as Graph);
  return { title: s.title, after, text: applyGraph(SRC, g, after) };
};

describe('⌘K commands', () => {
  const g = graph();

  it('finds steps fuzzily, accents and case aside', () => {
    expect(findStep(g, 'ship')?.id).toBe('ship');
    expect(findStep(g, 'SEND INV')?.id).toBe('inv');
    expect(findStep(g, 'paid')?.id).toBe('paid');
    expect(findStep(g, 'zzz')).toBeUndefined();
  });

  it('inserts on the single link when a step has one way out', () => {
    const r = run(g, 'quality check before ship');
    expect(r.title).toBe('Add step Quality check between Pick & pack and Ship goods');
    const q = r.after.nodes.find((n) => n.label === 'Quality check')!;
    expect(r.after.edges.some((e) => e.from === 'pick' && e.to === q.id)).toBe(true);
    expect(r.after.edges.some((e) => e.from === q.id && e.to === 'ship')).toBe(true);
    expect(r.after.edges.some((e) => e.from === 'pick' && e.to === 'ship')).toBe(false);
  });

  it('makes a decision from a question and branches off a step with several links', () => {
    const r = run(g, 'add Credit ok? after paid');
    expect(r.title).toBe('Add decision Credit ok? after Paid?');
    const n = r.after.nodes.find((x) => x.label === 'Credit ok?')!;
    expect(n.shape).toBe('diam');
    expect(r.after.edges.filter((e) => e.from === 'paid')).toHaveLength(3);
  });

  it('connects, renames and deletes by name', () => {
    expect(run(g, 'connect remind to done').after.edges.some((e) => e.from === 'remind' && e.to === 'done')).toBe(true);
    expect(run(g, 'back -> done').title).toBe('Connect Backorder to Close order');
    expect(run(g, 'rename ship to Dispatch').after.nodes.find((n) => n.id === 'ship')!.label).toBe('Dispatch');
    expect(run(g, 'delete backorder').after.nodes.some((n) => n.id === 'back')).toBe(false);
  });

  it('falls back to find, then to adding after the selection', () => {
    const s = suggest(g, 'invoice', 'ship');
    expect(s[0]).toMatchObject({ title: 'Find Send invoice', find: 'inv' });
    expect(s[1].title).toBe('Add step Invoice after Ship goods');
    expect(suggest(g, '   ')).toEqual([]);
  });

  it('keeps the edit minimal in the source', () => {
    const r = run(g, 'rename ship to Dispatch');
    const changed = r.text.split('\n').filter((l, i) => l !== SRC.split('\n')[i]);
    expect(changed).toHaveLength(1);
  });
});

describe('checks', () => {
  it('finds nothing wrong in a healthy flow', () => {
    expect(findIssues(graph())).toEqual([]);
  });

  it('flags an endless loop and a one-way decision, never an unconnected step', () => {
    const src = [
      'flowchart TD',
      '    a([Start]) --> b{OK?}',
      '    b -- yes --> c[Work]',
      '    c --> d[Check] --> c',
      '    e[Stray]',
    ].join('\n');
    const kinds = findIssues(graph(src)).map((i) => i.kind).sort();
    expect(kinds).toEqual(['branch', 'loop']);
    const loop = findIssues(graph(src)).find((i) => i.kind === 'loop')!;
    expect(loop.detail).toContain('Work');
    expect(loop.detail).toContain('Check');
  });
});
