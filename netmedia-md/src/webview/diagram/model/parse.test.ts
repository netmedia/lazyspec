// parseFlowchart: every fixture block parses; each supported syntax form maps to the expected node/edge/lane; everything
// else becomes a RawLine; garbage never throws.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseFlowchart, parseFlowchartCached, scanFlowchart } from './parse';
import type { Graph } from './types';

const dir = join(__dirname, '../../../../test/fixtures/diagrams');
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.mmd'))
  .sort()
  .map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8') }));

function graph(text: string): Graph {
  const r = parseFlowchart(text);
  if (!r.ok) throw new Error(r.reason);
  return r.graph;
}
const node = (g: Graph, id: string) => g.nodes.find((n) => n.id === id);

describe('fixtures', () => {
  it('has the 116 Mermaid docs blocks, the 5 croat ADR blocks and hyphen-ids.mmd', () => {
    expect(fixtures.length).toBe(122);
  });
  it('parses every fixture', () => {
    const failed = fixtures.flatMap((f) => {
      const r = parseFlowchart(f.text);
      return r.ok ? [] : [`${f.name}: ${r.reason}`];
    });
    expect(failed).toEqual([]);
  });
  it('reads the croat ADR-001 architecture diagram', () => {
    const g = graph(fixtures.find((f) => f.name === 'adr-1.mmd')!.text);
    expect(g.lanes.map((l) => l.id)).toEqual(['client', 'gateway', 'service', 'datastore']);
    expect(node(g, 'app')).toMatchObject({ label: 'Croat macOS app', lane: 'client', shape: 'rect', implicit: false });
    expect(g.edges.length).toBe(20);
    expect(g.edges.find((e) => e.from === 'chrome')).toMatchObject({ to: 'native', label: 'Chrome origin and length-prefixed JSON' });
    expect(g.raw).toEqual([]);
  });
  it('reads labelled, dotted and chained edges in ADR-003', () => {
    const g = graph(fixtures.find((f) => f.name === 'adr-3.mmd')!.text);
    expect(g.lanes.find((l) => l.id === 'PR')?.parent).toBe('DOC');
    expect(g.edges.find((e) => e.from === 'OK' && e.to === 'RT')?.label).toBe('no, first time');
    expect(g.edges.find((e) => e.from === 'PRW' && e.to === 'V')).toMatchObject({ kind: 'dotted', label: 'host says too long' });
    expect(g.edges.filter((e) => e.from === 'PRT' || e.to === 'PRT').length).toBe(2);
    expect(g.raw).toEqual([]);
  });
});

describe('header', () => {
  it('keeps frontmatter and init lines raw', () => {
    const g = graph('---\nconfig:\n  htmlLabels: false\n---\n%%{init: {"theme": "neutral"}}%%\nflowchart LR\n    a\n');
    expect(g).toMatchObject({ keyword: 'flowchart', dir: 'LR', headerLine: 5 });
    expect(g.raw.map((r) => r.line)).toEqual([0, 1, 2, 3, 4]);
  });
  it('reads graph TB and an indented header', () => {
    expect(graph('graph TB\n  a').keyword).toBe('graph');
    expect(graph('graph TB\n  a').dir).toBe('TB');
    expect(graph('    flowchart RL\n        a').dir).toBe('RL');
  });
  it('rejects other diagram types with a short reason', () => {
    const r = parseFlowchart('sequenceDiagram\n  A->>B: hi');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/Only flowcharts.*sequenceDiagram/);
    expect(parseFlowchart('').ok).toBe(false);
    expect(parseFlowchart('flowchart-elk TD\n a').ok).toBe(false);
  });
  it('rejects unbalanced subgraphs', () => {
    expect(parseFlowchart('flowchart TD\n  subgraph x\n  a').ok).toBe(false);
    expect(parseFlowchart('flowchart TD\n  a\n  end').ok).toBe(false);
  });
});

describe('nodes', () => {
  const CASES: [string, string, string, 'classic' | 'at'][] = [
    ['a[Text]', 'rect', 'Text', 'classic'],
    ['a(Text)', 'rounded', 'Text', 'classic'],
    ['a([Text])', 'stadium', 'Text', 'classic'],
    ['a[[Text]]', 'fr-rect', 'Text', 'classic'],
    ['a[(Text)]', 'cyl', 'Text', 'classic'],
    ['a((Text))', 'circle', 'Text', 'classic'],
    ['a(((Text)))', 'dbl-circ', 'Text', 'classic'],
    ['a{Text}', 'diam', 'Text', 'classic'],
    ['a{{Text}}', 'hex', 'Text', 'classic'],
    ['a[/Text/]', 'lean-r', 'Text', 'classic'],
    ['a[\\Text\\]', 'lean-l', 'Text', 'classic'],
    ['a[/Text\\]', 'trap-b', 'Text', 'classic'],
    ['a[\\Text/]', 'trap-t', 'Text', 'classic'],
    ['a>Text]', 'odd', 'Text', 'classic'],
    ['a["Say #quot;hi#quot; (now)"]', 'rect', 'Say "hi" (now)', 'classic'],
    ['a("`**bold** text`")', 'rounded', '`**bold** text`', 'classic'],
    ['a{"Amount over €5,000?"}', 'diam', 'Amount over €5,000?', 'classic'],
    ['a@{ shape: doc, label: "Invoice" }', 'doc', 'Invoice', 'at'],
    ['a@{ shape: sl-rect, label: "Manual input"}', 'sl-rect', 'Manual input', 'at'],
    ['a@{ shape: diamond }', 'diamond', 'a', 'at'],
  ];
  it.each(CASES)('%s', (src, shape, label, syntax) => {
    const g = graph(`flowchart TD\n    ${src}\n`);
    expect(g.nodes).toEqual([{ id: 'a', label, shape, syntax, lane: null, implicit: false, line: 1 }]);
    expect(g.raw).toEqual([]);
  });
  it('makes referenced-only nodes implicit', () => {
    const g = graph('flowchart LR\n    a --> b');
    expect(g.nodes).toEqual([
      { id: 'a', label: 'a', shape: 'rect', syntax: 'classic', lane: null, implicit: true, line: null },
      { id: 'b', label: 'b', shape: 'rect', syntax: 'classic', lane: null, implicit: true, line: null },
    ]);
  });
  it('takes the declaration from an edge line', () => {
    const g = graph('flowchart LR\n    a --> b{"Ok?"}\n    b --> c');
    expect(node(g, 'b')).toMatchObject({ shape: 'diam', label: 'Ok?', line: 1, implicit: false });
  });
  it('keeps multi-line markdown labels raw but still knows the node', () => {
    const g = graph('flowchart LR\n    markdown["`This **is** _Markdown_`"]\n    newLines["`Line1\n    Line 2\n    Line 3`"]\n    markdown --> newLines\n');
    expect(node(g, 'markdown')).toMatchObject({ label: '`This **is** _Markdown_`', line: 1 });
    expect(node(g, 'newLines')).toMatchObject({ implicit: true, line: null });
    expect(g.raw.map((r) => r.line)).toEqual([2, 3, 4]);
    expect(g.edges).toHaveLength(1);
  });
});

describe('edges', () => {
  const CASES: [string, string, string][] = [
    ['a --> b', 'arrow', ''],
    ['a --- b', 'open', ''],
    ['a -.-> b', 'dotted', ''],
    ['a ==> b', 'thick', ''],
    ['a ---> b', 'arrow', ''],
    ['a ----- b', 'open', ''],
    ['a-->b;', 'arrow', ''],
    ['a-->|Yes|b', 'arrow', 'Yes'],
    ['a -->|"no (reflow)"| b', 'arrow', 'no (reflow)'],
    ['a -.->|t| b', 'dotted', 't'],
    ['a ---->|No| b', 'arrow', 'No'],
    ['a -- text --> b', 'arrow', 'text'],
    ['a-- This is the text! ---b', 'open', 'This is the text!'],
    ['a -. maybe .-> b', 'dotted', 'maybe'],
    ['a == must ==> b', 'thick', 'must'],
    ['a -- "x, y" --> b', 'arrow', 'x, y'],
    ['a -- No ----> b', 'arrow', 'No'],
  ];
  it.each(CASES)('%s', (src, kind, label) => {
    const g = graph(`flowchart LR\n    ${src}\n`);
    expect(g.edges).toEqual([expect.objectContaining({ key: 'L1:0', from: 'a', to: 'b', label, kind, line: 1 })]);
    expect(g.raw).toEqual([]);
  });
  it('splits a chain into one edge per segment', () => {
    const g = graph('flowchart LR\n   A -- text --> B -- text2 --> C');
    expect(g.edges.map((e) => [e.key, e.from, e.to, e.label])).toEqual([
      ['L1:0', 'A', 'B', 'text'],
      ['L1:1', 'B', 'C', 'text2'],
    ]);
  });
});

describe('raw lines', () => {
  const RAW = [
    'a & b --> c',
    'a ~~~ b',
    'a:::hot --> b',
    'a@{ icon: "fa:user", label: "User" }',
    'a@{ img: "https://example.test/a.png", label: "Pic", pos: "t", h: 60 }',
    'classDef hot fill:#f96',
    'class a hot',
    'style a fill:#f9f',
    'linkStyle 0 stroke:#f00',
    'click a "https://example.test"',
    '%% note',
  ];
  it.each(RAW)('%s', (src) => {
    const g = graph(`flowchart LR\n    x --> y\n    ${src}\n`);
    expect(g.raw).toEqual([{ line: 2, text: `    ${src}`, lane: null }]);
    expect(g.edges).toHaveLength(1);
  });
  it('still knows the nodes of raw statements, but not edge ids', () => {
    expect(graph('flowchart LR\n    a & b --> c').nodes.map((n) => n.id)).toEqual(['a', 'b', 'c']);
    expect(graph('flowchart LR\n    a:::foo --> b').nodes.map((n) => n.id)).toEqual(['a', 'b']);
    const g = graph('flowchart LR\n  A e1@==> B\n  e1@{ animate: true }');
    expect(g.nodes.map((n) => n.id)).toEqual(['A', 'B']);
    expect(node(graph('flowchart TD\n    a@{ icon: "fa:user", label: "User" }'), 'a')).toMatchObject({ implicit: true, label: 'User' });
  });
  it('gives raw lines their lane', () => {
    const g = graph('flowchart LR\n  subgraph s\n    a:::x\n  end');
    expect(g.raw).toEqual([{ line: 2, text: '    a:::x', lane: 's' }]);
    expect(node(g, 'a')?.lane).toBe('s');
  });
});

describe('subgraphs', () => {
  const TEXT = [
    'flowchart LR',
    '    subgraph sales ["Sales #quot;EU#quot;"]',
    '        direction TB',
    '        a[A]',
    '        subgraph inner [Inner]',
    '            b',
    '        end',
    '    end',
    '    subgraph Ops team',
    '        c',
    '    end',
    '    subgraph "Quoted"',
    '        d',
    '    end',
    '    a --> sales',
    '    sales --> c',
  ].join('\n');
  it('reads ids, labels, nesting, direction and spans', () => {
    const g = graph(TEXT);
    expect(g.lanes).toEqual([
      { id: 'sales', label: 'Sales "EU"', parent: null, dir: 'TB', line: 1, endLine: 7 },
      { id: 'inner', label: 'Inner', parent: 'sales', dir: null, line: 4, endLine: 6 },
      { id: 'Ops team', label: 'Ops team', parent: null, dir: null, line: 8, endLine: 10 },
      { id: 'Quoted', label: 'Quoted', parent: null, dir: null, line: 11, endLine: 13 },
    ]);
    expect(g.nodes.map((n) => [n.id, n.lane])).toEqual([
      ['a', 'sales'],
      ['b', 'inner'],
      ['c', 'Ops team'],
      ['d', 'Quoted'],
    ]);
    expect(g.edges.map((e) => [e.from, e.to])).toEqual([
      ['a', 'sales'],
      ['sales', 'c'],
    ]);
  });
  it('never makes a node of a lane id referenced before its subgraph', () => {
    const g = graph('flowchart LR\n    x --> grp\n    subgraph grp\n        y\n    end');
    expect(g.nodes.map((n) => n.id)).toEqual(['x', 'y']);
  });
});

describe('format', () => {
  it('detects indent unit and line ending', () => {
    expect(graph('flowchart LR\r\n\ta --> b\r\n')).toMatchObject({ indent: '\t', eol: '\r\n' });
    expect(graph('flowchart LR\na-->b')).toMatchObject({ indent: '    ', eol: '\n' });
    expect(graph(fixtures.find((f) => f.name === 'docs-007.mmd')!.text).indent).toBe('  ');
  });
  it('never throws', () => {
    const junk = [
      '',
      '\n\n',
      'flowchart',
      'graph TD\n  subgraph x\n',
      'flowchart LR\n  a["unclosed\n',
      'flowchart LR\n  a@{ shape: rect\n',
      '---\ntitle: x',
      '\u0000￿',
      'flowchart TD\n' + '(['.repeat(1000),
      'flowchart TD\n  a -- -- -- b\n  a --> |',
      'flowchart TD\n  subgraph\n  end\n  subgraph a [\n  end',
    ];
    for (const t of junk) expect(() => parseFlowchart(t)).not.toThrow();
  });
});

describe('hyphenated ids', () => {
  const edges = (t: string) => graph(`flowchart TD\n    ${t}`).edges.map((e) => `${e.from}>${e.to}:${e.kind}`);
  it('reads step-1 style ids as one id, in declarations and edges', () => {
    const g = graph(fixtures.find((f) => f.name === 'hyphen-ids.mmd')!.text);
    expect(g.nodes.map((n) => n.id)).toEqual(['step-1', 'step-2', 'ship-it', 'back-order', 'done-1']);
    expect(node(g, 'step-1')).toMatchObject({ label: 'Order received', shape: 'stadium', implicit: false });
    expect(g.edges.map((e) => `${e.from}>${e.to}`)).toEqual(['step-1>step-2', 'step-2>ship-it', 'step-2>back-order', 'ship-it>done-1']);
    expect(g.raw).toEqual([]);
  });
  it('still ends an id at an arrow written without spaces', () => {
    expect(edges('step-1 --> step-2')).toEqual(['step-1>step-2:arrow']);
    expect(edges('a-->b')).toEqual(['a>b:arrow']);
    expect(edges('a---b')).toEqual(['a>b:open']);
    expect(edges('a-.->b')).toEqual(['a>b:dotted']);
    expect(edges('a-b-->c-d')).toEqual(['a-b>c-d:arrow']);
    expect(edges('x-y-z["X"] -- go --> b')).toEqual(['x-y-z>b:arrow']);
  });
  it('reads circle and cross markers without treating them as node ids', () => {
    expect(edges('A---oB')).toEqual(['A>B:--o']);
    expect(edges('a--x b')).toEqual(['a>b:--x']);
    const g = graph('flowchart TD\n    a & b-c --> d');
    expect(g.raw).toHaveLength(1);
    expect(g.edges).toEqual([]);
    expect(g.nodes.map((n) => n.id)).toEqual(['a', 'b-c', 'd']);
  });
});

describe('unreadable statements', () => {
  it('a statement line that names no node makes the whole block source-only', () => {
    for (const t of ['a b c', '--> b', '"quoted" --> b']) {
      const r = parseFlowchart(`flowchart TD\n    a --> b\n    ${t}`);
      expect(r.ok, t).toBe(false);
      if (!r.ok) expect(r.reason, t).toMatch(/^Line 3 /);
    }
  });
});

describe('rawIds', () => {
  it('collects every node a raw line names: & chains, :::, style, class, click', () => {
    const s = scanFlowchart([
      'flowchart TD', '    a --> b', '    c & d --> e', '    f:::hot', '    style g fill:#f00', '    class h,i hot',
      '    click j "https://example.com"', '    classDef hot fill:#f00', '    linkStyle 0 stroke:red',
    ].join('\n'));
    if (!s.ok) throw new Error(s.reason);
    expect([...s.scan.rawIds].sort()).toEqual(['c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']);
  });
});

describe('parseFlowchartCached', () => {
  it('returns the remembered result for the same text and matches parseFlowchart', () => {
    const t = fixtures[0].text;
    const a = parseFlowchartCached(t);
    expect(parseFlowchartCached(t)).toBe(a);
    expect(a).toEqual(parseFlowchart(t));
  });
  it('skips blocks that are not flowcharts, but accepts frontmatter and init lines before the header', () => {
    expect(parseFlowchartCached('sequenceDiagram\n  A->>B: hi').ok).toBe(false);
    expect(parseFlowchartCached('pie\n  "a": 1').ok).toBe(false);
    expect(parseFlowchartCached('---\ntitle: x\n---\n%%{init: {}}%%\n\nflowchart LR\n    a').ok).toBe(true);
    expect(parseFlowchartCached('---\n---\ngraph TD\n  a').ok).toBe(true);
    expect(parseFlowchartCached('\r\n  flowchart TD\r\n    a --> b\r\n').ok).toBe(true);
  });
  it('agrees with parseFlowchart on every fixture and stays bounded', () => {
    for (const f of fixtures) expect(parseFlowchartCached(f.text).ok, f.name).toBe(parseFlowchart(f.text).ok);
    const first = parseFlowchartCached(fixtures[0].text);
    for (const f of fixtures.slice(1, 20)) parseFlowchartCached(f.text);
    expect(parseFlowchartCached(fixtures[0].text)).not.toBe(first); // evicted, parsed again
  });
});
