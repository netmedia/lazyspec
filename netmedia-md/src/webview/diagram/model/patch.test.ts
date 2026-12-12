// applyGraph: no-op is byte-identical on every fixture; each kind of edit rewrites only the lines it touches; and every
// patched block still parses (here and in Mermaid 12).
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFlowchart } from './parse';
import { applyGraph, arrowToken, printEdge, printNode } from './patch';
import { EDGE_TYPES, type Direction, type GEdge, type GLane, type GNode, type Graph } from './types';
import { reconnectEdge, setEdgeCurve, setEdgeLabel } from './ops';
import { readLayout, writeLayout } from './layout';

const dir = join(__dirname, '../../../../test/fixtures/diagrams');
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.mmd'))
  .sort()
  .map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8') }));

let mermaid: Promise<{ parse: (text: string) => Promise<unknown> }> | undefined;
async function mermaidAccepts(text: string): Promise<boolean> {
  mermaid ??= import('mermaid').then((m) => m.default);
  try {
    await (await mermaid).parse(text);
    return true;
  } catch {
    return false;
  }
}

function graph(text: string): Graph {
  const r = parseFlowchart(text);
  if (!r.ok) throw new Error(r.reason);
  return r.graph;
}
/** Patch `text` with an edit made on a deep copy of its graph. */
function edit(text: string, fn: (g: Graph) => void): string {
  const before = graph(text);
  const after = structuredClone(before);
  fn(after);
  return applyGraph(text, before, after);
}
const nodeOf = (g: Graph, id: string): GNode => g.nodes.find((n) => n.id === id)!;
const edgeOf = (g: Graph, key: string): GEdge => g.edges.find((e) => e.key === key)!;
const newNode = (id: string, label: string, shape: string, lane: string | null): GNode =>
  ({ id, label, shape, syntax: 'classic', lane, implicit: false, line: null });
const newLane = (id: string, label: string, parent: string | null): GLane => ({ id, label, parent, dir: null, line: null, endLine: null });
const removeNode = (g: Graph, id: string): void => {
  g.nodes = g.nodes.filter((n) => n.id !== id);
  g.edges = g.edges.filter((e) => e.from !== id && e.to !== id);
};

const BASE = [
  '%%{init: {"theme": "neutral"}}%%', // 0
  'flowchart LR', // 1
  '    subgraph sales ["Sales"]', // 2
  '        order(["Order placed"])', // 3
  '        credit{"Credit OK?"}', // 4
  '    end', // 5
  '    subgraph wh ["Warehouse"]', // 6
  '        direction TB', // 7
  '        pick@{ shape: trap-t, label: "Pick and pack" }', // 8
  '        ship[Ship goods]', // 9
  '    end', // 10
  '    order --> credit', // 11
  '    credit -->|Yes| pick --> ship', // 12
  '    credit -- No --> hold[Hold order]', // 13
  '    classDef hot fill:#f96', // 14
  '    class hold hot', // 15
  '', // 16
];
const TEXT = BASE.join('\n');
/** BASE with changes applied by `fn` (splice from the bottom up so indices stay valid). */
function expected(fn: (lines: string[]) => void): string {
  const lines = BASE.slice();
  fn(lines);
  return lines.join('\n');
}
async function check(out: string, want: string): Promise<void> {
  expect(out).toBe(want);
  expect(parseFlowchart(out).ok).toBe(true);
  expect(await mermaidAccepts(out), out).toBe(true);
}

describe('base diagram', () => {
  it('parses as expected', async () => {
    const g = graph(TEXT);
    expect(g.nodes.map((n) => [n.id, n.lane, n.line, n.shape])).toEqual([
      ['order', 'sales', 3, 'stadium'],
      ['credit', 'sales', 4, 'diam'],
      ['pick', 'wh', 8, 'trap-t'],
      ['ship', 'wh', 9, 'rect'],
      ['hold', null, 13, 'rect'],
    ]);
    expect(g.edges.map((e) => e.key)).toEqual(['L11:0', 'L12:0', 'L12:1', 'L13:0']);
    expect(g.raw.map((r) => r.line)).toEqual([0, 14, 15]);
    expect(await mermaidAccepts(TEXT)).toBe(true);
  });
  it('no-op is byte-identical, also against a deep copy', () => {
    const g = graph(TEXT);
    expect(applyGraph(TEXT, g, g)).toBe(TEXT);
    expect(applyGraph(TEXT, g, structuredClone(g))).toBe(TEXT);
  });
});

describe('nodes', () => {
  it('relabels a node on its own line, keeping indentation', async () => {
    await check(edit(TEXT, (g) => (nodeOf(g, 'credit').label = 'Credit limit OK?')), expected((l) => (l[4] = '        credit{"Credit limit OK?"}')));
    await check(edit(TEXT, (g) => (nodeOf(g, 'ship').label = 'Ship (express)')), expected((l) => (l[9] = '        ship["Ship (express)"]')));
  });
  it('relabels a node declared inside an edge line by rewriting only that token', async () => {
    await check(edit(TEXT, (g) => (nodeOf(g, 'hold').label = 'Hold "it"')), expected((l) => (l[13] = '    credit -- No --> hold["Hold #quot;it#quot;"]')));
  });
  it('prints a changed shape with classic delimiters when it has them, else @{}', async () => {
    await check(edit(TEXT, (g) => (nodeOf(g, 'pick').shape = 'rect')), expected((l) => (l[8] = '        pick["Pick and pack"]')));
    await check(edit(TEXT, (g) => (nodeOf(g, 'order').shape = 'doc')), expected((l) => (l[3] = '        order@{ shape: doc, label: "Order placed" }')));
    await check(edit(TEXT, (g) => (nodeOf(g, 'ship').shape = 'diamond')), expected((l) => (l[9] = '        ship{"Ship goods"}')));
  });
  it('adds a node after the last declaration of its lane', async () => {
    await check(edit(TEXT, (g) => g.nodes.push(newNode('pack', 'Pack', 'rect', 'wh'))), expected((l) => l.splice(10, 0, '        pack["Pack"]')));
  });
  it('adds a top-level node before the first edge line', async () => {
    await check(
      edit(TEXT, (g) => g.nodes.push(newNode('note', 'Note', 'text', null))),
      expected((l) => l.splice(11, 0, '    note@{ shape: text, label: "Note" }')),
    );
  });
  it('removes a node, its declaration line and the segments that reference it', async () => {
    await check(
      edit(TEXT, (g) => removeNode(g, 'ship')),
      expected((l) => {
        l[12] = '    credit -->|Yes| pick';
        l.splice(9, 1);
      }),
    );
    await check(edit(TEXT, (g) => removeNode(g, 'credit')), expected((l) => {
      l.splice(11, 3, '    pick --> ship', '    hold[Hold order]');
      l.splice(4, 1);
    }));
  });
  it('moves a node to another lane', async () => {
    await check(
      edit(TEXT, (g) => (nodeOf(g, 'ship').lane = 'sales')),
      expected((l) => {
        l.splice(9, 1);
        l.splice(5, 0, '        ship[Ship goods]');
      }),
    );
    await check(
      edit(TEXT, (g) => (nodeOf(g, 'hold').lane = 'wh')),
      expected((l) => {
        l[13] = '    credit -- No --> hold';
        l.splice(10, 0, '        hold[Hold order]');
      }),
    );
    await check(
      edit(TEXT, (g) => (nodeOf(g, 'order').lane = null)),
      expected((l) => {
        l.splice(11, 0, '    order(["Order placed"])');
        l.splice(3, 1);
      }),
    );
    const moved = graph(edit(TEXT, (g) => (nodeOf(g, 'hold').lane = 'wh')));
    expect(nodeOf(moved, 'hold')).toMatchObject({ lane: 'wh', label: 'Hold order' });
  });
  it('gives an implicit node a declaration when it gets a label', async () => {
    await check(edit('flowchart LR\n    a --> b\n', (g) => (nodeOf(g, 'b').label = 'Bee')), 'flowchart LR\n    b["Bee"]\n    a --> b\n');
    await check(edit('flowchart LR\n    id\n', (g) => (nodeOf(g, 'id').label = 'Node')), 'flowchart LR\n    id["Node"]\n');
  });
});

describe('edges', () => {
  it('adds an edge after the last edge line', async () => {
    const add = (e: Partial<GEdge>) => (g: Graph) => g.edges.push({ key: 'new:1', from: 'ship', to: 'hold', label: '', kind: 'arrow', line: null, ...e });
    await check(edit(TEXT, add({})), expected((l) => l.splice(14, 0, '    ship --> hold')));
    await check(
      edit(TEXT, add({ label: 'needs (manual) check', kind: 'dotted' })),
      expected((l) => l.splice(14, 0, '    ship -.->|"needs (manual) check"| hold')),
    );
  });
  it('changes a label or kind by rewriting only the arrow', async () => {
    await check(edit(TEXT, (g) => (edgeOf(g, 'L12:0').label = 'Approved')), expected((l) => (l[12] = '    credit -->|Approved| pick --> ship')));
    await check(edit(TEXT, (g) => (edgeOf(g, 'L11:0').kind = 'dotted')), expected((l) => (l[11] = '    order -.-> credit')));
    await check(edit(TEXT, (g) => (edgeOf(g, 'L13:0').label = 'Rejected')), expected((l) => (l[13] = '    credit -->|Rejected| hold[Hold order]')));
    await check(edit(TEXT, (g) => (edgeOf(g, 'L13:0').label = '')), expected((l) => (l[13] = '    credit --> hold[Hold order]')));
    await check(edit(TEXT, (g) => (edgeOf(g, 'L12:1').kind = 'thick')), expected((l) => (l[12] = '    credit -->|Yes| pick ==> ship')));
  });
  it('removes an edge, re-emitting what is left of a chain', async () => {
    const drop = (key: string) => (g: Graph) => (g.edges = g.edges.filter((e) => e.key !== key));
    await check(edit(TEXT, drop('L12:0')), expected((l) => (l[12] = '    pick --> ship')));
    await check(edit(TEXT, drop('L11:0')), expected((l) => l.splice(11, 1)));
    await check(edit(TEXT, drop('L13:0')), expected((l) => (l[13] = '    hold[Hold order]')));
    await check(edit('flowchart LR\n    a --> b --> c --> d\n', drop('L1:1')), 'flowchart LR\n    a --> b\n    c --> d\n');
    await check(edit('flowchart LR\n    a["A"] --> b["B"]\n', drop('L1:0')), 'flowchart LR\n    a["A"]\n    b["B"]\n');
    await check(edit('flowchart LR\n    a --> b\n', drop('L1:0')), 'flowchart LR\n    a\n    b\n');
  });
  it('quotes labels with Mermaid-significant characters', () => {
    expect(arrowToken('arrow', 'no (reflow)')).toBe('-->|"no (reflow)"|');
    expect(arrowToken('open', 'a|b')).toBe('---|"a#124;b"|');
    expect(arrowToken('thick', 'say "hi"')).toBe('==>|"say #quot;hi#quot;"|');
    expect(arrowToken('dotted', 'plain words')).toBe('-.->|plain words|');
    expect(printEdge({ key: 'new:1', from: 'a', to: 'b', label: '', kind: 'open', line: null })).toBe('a --- b');
    expect(printNode(newNode('a', 'A "x"', 'stadium', null), '  ')).toBe('  a(["A #quot;x#quot;"])');
    expect(printNode(newNode('a', 'Docs', 'docs', null), '')).toBe('a@{ shape: docs, label: "Docs" }');
  });
  it('round-trips a quoted label with a pipe', async () => {
    const out = edit('flowchart LR\n    a --> b\n', (g) => (edgeOf(g, 'L1:0').label = 'a|b (c)'));
    expect(out).toBe('flowchart LR\n    a -->|"a#124;b (c)"| b\n');
    expect(graph(out).edges[0].label).toBe('a|b (c)');
    expect(await mermaidAccepts(out)).toBe(true);
  });
});

describe('lanes and direction', () => {
  it('renames a lane on its subgraph line', async () => {
    await check(edit(TEXT, (g) => (g.lanes[0].label = 'Sales team')), expected((l) => (l[2] = '    subgraph sales ["Sales team"]')));
  });
  it('changes, removes or adds a lane direction', async () => {
    await check(edit(TEXT, (g) => (g.lanes[1].dir = 'LR')), expected((l) => (l[7] = '        direction LR')));
    await check(edit(TEXT, (g) => (g.lanes[1].dir = null)), expected((l) => l.splice(7, 1)));
    await check(edit(TEXT, (g) => (g.lanes[0].dir = 'TB')), expected((l) => l.splice(3, 0, '        direction TB')));
  });
  it('adds a lane with its nodes before the edges', async () => {
    await check(
      edit(TEXT, (g) => {
        g.lanes.push(newLane('fin', 'Finance', null));
        g.nodes.push(newNode('inv', 'Invoice', 'doc', 'fin'));
      }),
      expected((l) => l.splice(11, 0, '    subgraph fin ["Finance"]', '        inv@{ shape: doc, label: "Invoice" }', '    end')),
    );
  });
  it('adds a nested lane inside an existing one', async () => {
    await check(
      edit(TEXT, (g) => {
        g.lanes.push(newLane('qa', 'QA', 'wh'));
        g.nodes.push(newNode('check2', 'Check', 'rect', 'qa'));
      }),
      expected((l) => l.splice(10, 0, '        subgraph qa ["QA"]', '            check2["Check"]', '        end')),
    );
  });
  it('rewrites only the header for the graph direction', async () => {
    await check(edit(TEXT, (g) => (g.dir = 'TD')), expected((l) => (l[1] = 'flowchart TD')));
    expect(edit('graph\n  a', (g) => (g.dir = 'LR'))).toBe('graph LR\n  a');
  });
});

describe('line endings', () => {
  it('keeps CRLF and a missing trailing newline', async () => {
    const crlf = BASE.slice(0, -1).join('\r\n');
    const lines = BASE.slice(0, -1);
    lines[4] = '        credit{"Credit limit OK?"}';
    expect(edit(crlf, (g) => (nodeOf(g, 'credit').label = 'Credit limit OK?'))).toBe(lines.join('\r\n'));
    const add = (g: Graph) => g.edges.push({ key: 'new:1', from: 'b', to: 'c', label: '', kind: 'arrow', line: null });
    expect(edit('flowchart LR\r\n    a --> b', add)).toBe('flowchart LR\r\n    a --> b\r\n    b --> c');
    expect(edit('flowchart LR\n    a --> b\n', add)).toBe('flowchart LR\n    a --> b\n    b --> c\n');
  });
  it('drops the last line without adding a newline', () => {
    expect(edit('flowchart LR\n    a\n    b', (g) => removeNode(g, 'b'))).toBe('flowchart LR\n    a');
  });
});

type Edit = [string, (g: Graph) => void, ((g: Graph) => void)?];
/** A battery of edits that make sense for any parsed graph. */
function editsFor(g: Graph): Edit[] {
  const out: Edit[] = [];
  const declared = g.nodes.find((n) => n.line !== null);
  const first = g.nodes[0];
  const lane = g.lanes[0];
  const label = 'Renamed "x" (1)';
  if (declared) {
    out.push([`relabel ${declared.id}`, (a) => (nodeOf(a, declared.id).label = label), (p) => expect(nodeOf(p, declared.id).label).toBe(label)]);
    out.push([`reshape ${declared.id}`, (a) => (nodeOf(a, declared.id).shape = 'hex')]);
    out.push([`reshape ${declared.id} to doc`, (a) => (nodeOf(a, declared.id).shape = 'doc')]);
    const target = g.lanes.find((l) => l.id !== declared.lane)?.id ?? null;
    if (target !== declared.lane) out.push([`move ${declared.id}`, (a) => (nodeOf(a, declared.id).lane = target)]);
  }
  if (first) {
    out.push([`relabel implicit-or-not ${first.id}`, (a) => (nodeOf(a, first.id).label = 'Other')]);
    out.push([`remove ${first.id}`, (a) => removeNode(a, first.id)]);
    out.push([
      'add node + edge',
      (a) => {
        a.nodes.push(newNode('zz_new', 'New (step)', 'rect', lane?.id ?? null));
        a.edges.push({ key: 'new:1', from: first.id, to: 'zz_new', label: 'go; now', kind: 'arrow', line: null });
      },
    ]);
  }
  if (g.edges[0]) {
    const key = g.edges[0].key;
    out.push([`edge label ${key}`, (a) => (edgeOf(a, key).label = 'why (not)?'), (p) => expect(p.edges.some((e) => e.label === 'why (not)?')).toBe(true)]);
    out.push([`edge kind ${key}`, (a) => (edgeOf(a, key).kind = 'thick')]);
    out.push([`remove edge ${key}`, (a) => (a.edges = a.edges.filter((e) => e.key !== key))]);
  }
  out.push(['new lane', (a) => {
    a.lanes.push(newLane('zz_lane', 'Lane (new)', null));
    a.nodes.push(newNode('zz_in', 'Inside', 'cyl', 'zz_lane'));
  }]);
  out.push(['direction', (a) => (a.dir = (g.dir === 'LR' ? 'TD' : 'LR') as Direction)]);
  if (lane) {
    out.push([`rename lane ${lane.id}`, (a) => (a.lanes[0].label = 'Renamed (lane)')]);
    out.push([`lane direction ${lane.id}`, (a) => (a.lanes[0].dir = lane.dir === 'LR' ? 'TB' : 'LR')]);
  }
  return out;
}

describe('fixtures', () => {
  it.each(fixtures)('$name: no-op patch is byte-identical', ({ text }) => {
    const g = graph(text);
    expect(applyGraph(text, g, structuredClone(g))).toBe(text);
  });
  it.each(fixtures)('$name: edits stay valid Mermaid', async ({ text }) => {
    const g = graph(text);
    const valid = await mermaidAccepts(text);
    for (const [what, fn, verify] of editsFor(g)) {
      const after = structuredClone(g);
      fn(after);
      const out = applyGraph(text, g, after);
      const r = parseFlowchart(out);
      expect(r.ok, `${what}\n${out}`).toBe(true);
      if (r.ok && verify) verify(r.graph);
      if (valid) expect(await mermaidAccepts(out), `${what}\n${out}`).toBe(true);
    }
  });
  it('hyphenated ids: Mermaid accepts the fixture and every edit of it', async () => {
    const { text } = fixtures.find((f) => f.name === 'hyphen-ids.mmd')!;
    expect(await mermaidAccepts(text)).toBe(true);
    const g = graph(text);
    expect(editsFor(g).length).toBeGreaterThan(5);
    for (const [what, fn] of editsFor(g)) {
      const after = structuredClone(g);
      fn(after);
      const out = applyGraph(text, g, after);
      expect(parseFlowchart(out).ok, `${what}\n${out}`).toBe(true);
      expect(await mermaidAccepts(out), `${what}\n${out}`).toBe(true);
    }
  });
  it('Mermaid accepts the ADR diagrams as written', async () => {
    for (const f of fixtures.filter((x) => x.name.startsWith('adr-'))) expect(await mermaidAccepts(f.text), f.name).toBe(true);
  });
});


describe('direct editing persistence', () => {
  it.each(Object.keys(EDGE_TYPES))('keeps a Mermaid %s link and preserves its operator across label edits', async (op) => {
    const text = `flowchart LR\n    a ${op}|old| b`;
    const before = graph(text);
    const next = applyGraph(text, before, setEdgeLabel(before, before.edges[0].key, 'updated'));
    expect(next).toBe(text.replace('|old|', '|updated|'));
    expect(await mermaidAccepts(next)).toBe(true);
  });

  it('keeps a named link at the same index on reconnection and resets its curve independently of animation', async () => {
    const text = 'flowchart LR\n    a e1@--> b --> c\n    e1@{ animate: true, curve: basis }\n    linkStyle 0 stroke:red';
    const before = graph(text);
    const key = before.edges[0].key;
    const rewired = applyGraph(text, before, reconnectEdge(before, key, 'to', 'c'));
    expect(graph(rewired).edges.map((edge) => [edge.from, edge.to, edge.id, edge.curve])).toEqual([
      ['a', 'c', 'e1', 'basis'], ['b', 'c', undefined, undefined],
    ]);
    const rewiredGraph = graph(rewired);
    const next = applyGraph(rewired, rewiredGraph, setEdgeCurve(rewiredGraph, rewiredGraph.edges[0].key));
    expect(next).toContain('e1@{ animate: true }\n    linkStyle 0 stroke:red');
    expect(graph(next).edges[0].curve).toBeUndefined();
    expect(await mermaidAccepts(next)).toBe(true);
  });

  it('keeps layout in a Mermaid comment, preserving the original lines and CRLF on reset', async () => {
    const text = 'flowchart LR\r\n    a --> b\r\n    %% authored comment';
    const layout = { nodes: new Map([['a', { x: -24.2, y: 36 }]]), bends: new Map() };
    const saved = writeLayout(text, layout, 0, '\r\n');
    expect(readLayout(saved)).toEqual(layout);
    expect(await mermaidAccepts(saved)).toBe(true);
    expect(writeLayout(saved, readLayout(''), 0, '\r\n')).toBe(text);
  });
});
