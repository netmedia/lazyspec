// Visual diagram editor: the inspector built from a Graph (only with a selection), the header toolbar / More shapes / Lanes,
// quick-add handles, link selection and drops, and editor.ts emitting exactly the expected block text (one onText per edit,
// minimal line changes). Opening, selecting, popovers and drag-over never emit. Uses the real model modules; the mermaid
// render is a stub drawing one g.node per step and one link path (`L_<from>_<to>_<n>`) per link.
import { afterEach, describe, it, expect } from 'vitest';
import { DiagramEditor, KEPT_LINE_NOTE } from '../src/webview/diagram/editor';
import type { DiagramHost, RenderResult } from '../src/webview/diagram/editor';
import { renderInspector } from '../src/webview/diagram/panels/inspector';
import { parseFlowchart } from '../src/webview/diagram/model/parse';
import { setLabel } from '../src/webview/diagram/model/ops';
import { SHAPE_MIME } from '../src/webview/diagram/canvas/drop';
import { SHAPES } from '../src/webview/diagram/shapes/catalog';
import { FAMILIES } from '../src/webview/diagram/shapes/families';

const SRC = [
  'flowchart TD',
  '    a(["Start"])',
  '    q{"Approved?"}',
  '    b["Ship"]',
  '    a --> q',
  '    q -->|No| b',
].join('\n');

const LANES = [
  'flowchart LR',
  '    subgraph fin ["Finance"]',
  '        inv@{ shape: doc, label: "Invoice" }',
  '    end',
  '    subgraph wh ["Warehouse"]',
  '        ship["Ship goods"]',
  '    end',
  '    ship --> inv',
].join('\n');

/** Stub render: one g.node per parsed step, half of them carrying data-id, the rest Mermaid's element id. */
async function render(text: string): Promise<RenderResult> {
  const r = parseFlowchart(text);
  if (!r.ok) return { error: r.reason };
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 200 200');
  r.graph.nodes.forEach((n, i) => {
    const g = document.createElementNS(NS, 'g');
    g.setAttribute('class', 'node');
    if (i % 2) g.setAttribute('data-id', n.id);
    g.id = `md-mermaid-1-flowchart-${n.id}-${i}`;
    g.append(document.createElementNS(NS, 'rect'));
    svg.append(g);
  });
  const paths = document.createElementNS(NS, 'g');
  paths.setAttribute('class', 'edgePaths');
  const count = new Map<string, number>();
  for (const e of r.graph.edges) {
    const pair = `${e.from}_${e.to}`;
    const n = count.get(pair) ?? 0;
    count.set(pair, n + 1);
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('class', 'flowchart-link');
    path.setAttribute('d', 'M0,0L10,10');
    path.setAttribute('data-id', `L_${pair}_${n}`);
    path.id = `md-mermaid-1-L_${pair}_${n}`;
    paths.append(path);
  }
  svg.append(paths);
  return { svg: svg.outerHTML };
}

// The test host owns the same render lifecycle as the live preview block.
class TestDiagramEditor extends DiagramEditor {
  rendered = Promise.resolve();

  constructor(text: string, host: DiagramHost, viewport: HTMLDivElement, select?: string) {
    super(text, host, { viewport, select });
    this.dom.append(viewport);
  }

  override setText(text: string) {
    super.setText(text);
    this.renderArtwork();
  }

  renderArtwork() {
    this.rendered = render(this.value).then(result => {
      if (result.svg) {
        this.beforeArtworkChange();
        this.dom.querySelector('.md-preview-artwork')!.innerHTML = result.svg;
      }
      this.artworkChanged(result.error ?? null);
    });
  }
}

const open: DiagramEditor[] = [];
function setup(text = SRC, select?: string) {
  const emitted: string[] = [];
  const calls: string[] = [];
  const viewport = document.createElement('div');
  const artwork = document.createElement('div');
  artwork.className = 'md-preview-artwork';
  viewport.append(artwork);
  const host: DiagramHost = {
    onText: (t) => { emitted.push(t); ed.renderArtwork(); },
    undo: () => calls.push('undo'), redo: () => calls.push('redo'), done: () => calls.push('done'), source: () => calls.push('source'),
  };
  const ed = new TestDiagramEditor(text, host, viewport, select);
  document.body.append(ed.dom);
  open.push(ed);
  ed.renderArtwork();
  return { ed, emitted, calls };
}
const node = (ed: DiagramEditor, id: string) =>
  [...ed.dom.querySelectorAll('g.node')].find((g) => g.getAttribute('data-id') === id || g.id.includes(`-flowchart-${id}-`))!;
const click = (el: Element, type = 'click') => el.dispatchEvent(new MouseEvent(type, { bubbles: true }));
const press = (el: Element, key: string, init: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }));
const canvas = (ed: DiagramEditor) => ed.dom.querySelector<HTMLElement>('.md-dg-canvas')!;
const lines = (t: string) => t.split('\n');

afterEach(() => { open.splice(0).forEach((e) => { e.destroy(); e.dom.remove(); }); });

describe('inspector', () => {
  const graph = () => { const r = parseFlowchart(LANES); if (!r.ok) throw new Error(r.reason); return r.graph; };
  const actions = { edit: () => {}, startConnect: () => {}, remove: () => {}, insertOn: () => {}, removeLink: () => {} };

  it('shows the selected step: label, symbol of all shapes grouped by family, lane, outgoing links', () => {
    const box = document.createElement('div');
    expect(renderInspector(box, graph(), 'ship', actions)).toBe(true);
    expect(box.querySelector<HTMLInputElement>('.md-dg-label')!.value).toBe('Ship goods');
    const symbol = box.querySelector<HTMLSelectElement>('.md-dg-symbol')!;
    expect(symbol.options.length).toBe(SHAPES.length);
    expect(SHAPES.length).toBe(53);
    expect([...symbol.querySelectorAll('optgroup')].map((g) => g.label)).toEqual(
      Object.values(FAMILIES).map((f) => f.name).filter((name) => SHAPES.some((s) => FAMILIES[s.family].name === name)));
    expect(symbol.value).toBe('rect');
    const lane = box.querySelector<HTMLSelectElement>('.md-dg-lane')!;
    expect(lane.value).toBe('wh');
    expect([...lane.options].map((o) => o.textContent)).toEqual(['No group', 'Finance', 'Warehouse']);
    expect([...box.querySelectorAll('.md-dg-to')].map((e) => e.textContent)).toEqual(['→ Invoice']);
    expect([...box.querySelectorAll('button')].map((b) => b.textContent)).toEqual(expect.arrayContaining(['Connect to…', 'Delete step']));
  });

  it('with nothing selected it is empty and reports hidden', () => {
    const box = document.createElement('div');
    box.append(document.createElement('p'));
    expect(renderInspector(box, graph(), null, actions)).toBe(false);
    expect(box.childElementCount).toBe(0);
    expect(renderInspector(box, graph(), null, actions, 'no-such-link')).toBe(false);
  });

  it('shows a selected link: route, label, style, Insert step here, Remove link', () => {
    const box = document.createElement('div');
    const g = graph();
    const calls: string[] = [];
    const key = g.edges[0].key;
    expect(renderInspector(box, g, null, { ...actions, insertOn: (k) => calls.push(`insert:${k}`), removeLink: (k) => calls.push(`remove:${k}`) }, key)).toBe(true);
    expect(box.querySelector('.md-dg-route')!.textContent).toBe('Ship goods → Invoice');
    expect(box.querySelector<HTMLSelectElement>('.md-dg-kind')!.value).toBe('arrow');
    const buttons = [...box.querySelectorAll('button')];
    buttons.find((b) => b.textContent === 'Insert step here')!.click();
    buttons.find((b) => b.textContent === 'Remove link')!.click();
    expect(calls).toEqual([`insert:${key}`, `remove:${key}`]);
  });
});

describe('DiagramEditor', () => {
  it('opening, selecting and walking with the arrows never emit', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    click(node(ed, 'q'));
    expect(ed.selected).toBe('q');
    expect(node(ed, 'q').classList.contains('md-dg-sel')).toBe(true);
    press(canvas(ed), 'ArrowDown');
    expect(ed.selected).toBe('b');
    press(canvas(ed), 'Escape');
    expect(ed.selected).toBeNull();
    expect(emitted).toEqual([]);
  });

  it('rename rewrites only the declaration line', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    click(node(ed, 'b'));
    press(canvas(ed), 'Enter');
    const input = ed.dom.querySelector<HTMLInputElement>('.md-dg-rename')!;
    input.value = 'Ship goods';
    press(input, 'Enter');
    expect(emitted).toEqual([SRC.replace('    b["Ship"]', '    b["Ship goods"]')]);
    expect(ed.value).toBe(emitted[0]);
  });

  it('edits and clears a connector label inline with one source change per commit', async () => {
    const { ed, emitted } = setup(SRC);
    await ed.rendered;
    const link = () => ed.dom.querySelectorAll('path.flowchart-link')[1];
    click(link(), 'dblclick');
    const input = () => ed.dom.querySelector<HTMLInputElement>('[aria-label="Connector label"]')!;
    expect(input().value).toBe('No');
    input().value = 'Needs review';
    press(input(), 'Enter');
    expect(emitted).toEqual([SRC.replace('|No|', '|Needs review|')]);
    await ed.rendered;
    press(canvas(ed), 'F2');
    expect(input().value).toBe('Needs review');
    input().value = '';
    press(input(), 'Enter');
    expect(emitted[1]).toBe(SRC.replace('|No|', ''));
  });

  it('rename blur commits without taking focus from the next control', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    click(node(ed, 'b'));
    press(canvas(ed), 'Enter');
    const input = ed.dom.querySelector<HTMLInputElement>('.md-dg-rename')!;
    input.value = 'Ship goods';
    const done = ed.dom.querySelector<HTMLButtonElement>('[aria-label="Done editing the diagram"]')!;
    done.focus();
    expect(document.activeElement).toBe(done);
    expect(emitted).toEqual([SRC.replace('    b["Ship"]', '    b["Ship goods"]')]);
  });

  it('deletes a selected group in one transaction and keeps raw-referenced steps', async () => {
    const { ed, emitted } = setup(`${SRC}\n    style b fill:#f9f`);
    await ed.rendered;
    click(node(ed, 'a'));
    for (const id of ['q', 'b']) {
      node(ed, id).dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true }));
    }
    press(canvas(ed), 'Delete');
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toContain('    style b fill:#f9f');
    expect(emitted[0]).not.toContain('a(["Start"])');
    expect(emitted[0]).not.toContain('q{"Approved?"}');
    expect(ed.selected).toBe('b');
    expect(ed.dom.querySelector('.md-dg-hint')?.hasAttribute('data-visible')).toBe(true);
  });

  it('A after a decision adds a step on the Yes branch, keeping every existing line', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    click(node(ed, 'q'));
    press(canvas(ed), 'Tab');
    expect(emitted).toEqual([]);
    press(canvas(ed), 'a');
    expect(emitted.length).toBe(1);
    const id = ed.selected!;
    expect(id).not.toBe('q');
    // every original line kept, in order; only the new step and its Yes link are added
    const out = lines(emitted[0]);
    const kept = lines(SRC);
    expect(out.filter((l) => kept.includes(l))).toEqual(kept);
    const added = out.filter((l) => !kept.includes(l)).map((l) => l.trim());
    expect(added).toEqual([`${id}["New step"]`, `q -->|Yes| ${id}`]);
    expect(parseFlowchart(emitted[0]).ok).toBe(true);
  });

  it('C then a click connects two steps with one new line', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    click(node(ed, 'a'));
    press(canvas(ed), 'c', { code: 'KeyC' });
    click(node(ed, 'b'));
    expect(emitted.length).toBe(1);
    expect(lines(emitted[0]).slice(0, lines(SRC).length)).toEqual(lines(SRC));
    expect(lines(emitted[0]).slice(lines(SRC).length).map((l) => l.trim())).toEqual(['a --> b']);
    expect(ed.selected).toBe('a');
  });

  it('Delete removes the step and its links, and nothing else', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    click(node(ed, 'b'));
    press(canvas(ed), 'Delete');
    expect(emitted).toEqual([['flowchart TD', '    a(["Start"])', '    q{"Approved?"}', '    a --> q'].join('\n')]);
    expect(ed.selected).toBe('q');
  });

  it('external text (undo, source edit) updates without emitting; ⌘Z goes to the host', async () => {
    const { ed, emitted, calls } = setup(SRC, 'b');
    await ed.rendered;
    ed.setText(SRC.replace('Ship', 'Send'));
    await ed.rendered;
    expect(ed.selected).toBe('b');
    expect(ed.dom.querySelector<HTMLInputElement>('.md-dg-label')!.value).toBe('Send');
    press(canvas(ed), 'z', { code: 'KeyZ', metaKey: true });
    press(canvas(ed), 'z', { code: 'KeyZ', metaKey: true, shiftKey: true });
    expect(calls).toEqual(['undo', 'redo']);
    expect(emitted).toEqual([]);
  });
});

describe('⌘S from the editor reaches the document save (sync.ts listens on document)', () => {
  /** Keydowns that bubbled up to `document`, as sync.ts would see them. */
  function reaching() {
    const seen: string[] = [];
    const on = (e: KeyboardEvent) => seen.push(`${e.metaKey || e.ctrlKey ? 'mod+' : ''}${e.key}`);
    document.addEventListener('keydown', on);
    return { seen, off: () => document.removeEventListener('keydown', on) };
  }
  const save = (el: Element, ctrl = false) => press(el, 's', { code: 'KeyS', ...(ctrl ? { ctrlKey: true } : { metaKey: true }) });

  it('the step label field commits, then lets ⌘S / Ctrl+S through; other keys stop there', async () => {
    const { ed, emitted } = setup(SRC, 'b');
    await ed.rendered;
    const r = reaching();
    try {
      const label = ed.dom.querySelector<HTMLInputElement>('.md-dg-label')!;
      label.value = 'Ship goods';
      press(label, 'x');
      expect(r.seen).toEqual([]);
      save(label);
      expect(r.seen).toEqual(['mod+s']);
      expect(emitted).toEqual([SRC.replace('    b["Ship"]', '    b["Ship goods"]')]);
      // the rebuilt field holds the committed label; Ctrl+S with nothing changed saves without another edit
      const again = ed.dom.querySelector<HTMLInputElement>('.md-dg-label')!;
      expect(again.value).toBe('Ship goods');
      save(again, true);
      again.dispatchEvent(new Event('change'));
      expect(r.seen).toEqual(['mod+s', 'mod+s']);
      expect(emitted.length).toBe(1);
    } finally { r.off(); }
  });

  it('a link label field commits on ⌘S and lets it through', async () => {
    const { ed, emitted } = setup(SRC, 'q');
    await ed.rendered;
    const r = reaching();
    try {
      const input = ed.dom.querySelector<HTMLInputElement>('.md-dg-link .md-dg-input')!;
      input.value = 'Rejected';
      press(input, 'Enter', { isComposing: true });
      save(input);
      expect(r.seen).toEqual(['mod+s']);
      expect(emitted).toEqual([SRC.replace('q -->|No| b', 'q -->|Rejected| b')]);
    } finally { r.off(); }
  });

  it('the new-lane field (Groups menu) lets ⌘S through without adding a lane; Enter stays inside', async () => {
    const { ed, emitted } = setup(SRC);
    await ed.rendered;
    const r = reaching();
    try {
      [...ed.dom.querySelectorAll('button')].find((b) => b.textContent === 'Groups')!.click();
      const lane = ed.dom.querySelector<HTMLInputElement>('.md-dg-pop input[aria-label="New group name"]')!;
      lane.value = 'Fin';
      save(lane);
      press(lane, 'a');
      expect(r.seen).toEqual(['mod+s']);
      expect(emitted).toEqual([]);
    } finally { r.off(); }
  });

  it('the canvas lets ⌘S through untouched', async () => {
    const { ed, emitted } = setup(SRC, 'b');
    await ed.rendered;
    const r = reaching();
    try {
      save(canvas(ed));
      press(canvas(ed), 'ArrowUp');
      expect(r.seen).toEqual(['mod+s']);
      expect(emitted).toEqual([]);
    } finally { r.off(); }
  });
});

describe('Delete of a step a raw line also names', () => {
  const cases: [string, string][] = [
    ['& chain', '    a & b --> q'],
    ['style', '    style b fill:#f9f'],
    ['class', '    class a,b hot'],
    [':::', '    b:::hot'],
    ['click', '    click b "https://example.com"'],
  ];
  it.each(cases)('%s: keeps the step and says why', async (_what, extra) => {
    const text = `${SRC}\n${extra}`;
    const { ed, emitted } = setup(text);
    await ed.rendered;
    click(node(ed, 'b'));
    press(canvas(ed), 'Delete');
    expect(emitted).toEqual([]);
    expect(ed.value).toBe(text);
    expect(ed.selected).toBe('b');
    expect(ed.dom.querySelector('.md-dg-hint')!.textContent).toBe(KEPT_LINE_NOTE);
    click(node(ed, 'a'));
    expect(ed.dom.querySelector('.md-dg-hint')!.textContent).not.toBe(KEPT_LINE_NOTE);
  });

  it('a step no raw line names is still deleted', async () => {
    const { ed, emitted } = setup(`${SRC}\n    style a fill:#f9f`);
    await ed.rendered;
    click(node(ed, 'b'));
    press(canvas(ed), 'Delete');
    expect(emitted.length).toBe(1);
    expect(emitted[0]).not.toMatch(/\bb\b/);
  });
});

describe('teardown', () => {
  it('an edit after destroy (late blur of a rename box) never calls onText', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    click(node(ed, 'b'));
    press(canvas(ed), 'Enter');
    const input = ed.dom.querySelector<HTMLInputElement>('.md-dg-rename')!;
    input.value = 'Late';
    ed.destroy();
    input.dispatchEvent(new FocusEvent('blur'));
    ed.edit((g) => setLabel(g, 'a', 'Also late'));
    expect(emitted).toEqual([]);
  });
});

const dragEvent = (type: string, shape: string) => {
  const e = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(e, 'dataTransfer', { value: { types: [SHAPE_MIME], getData: (t: string) => (t === SHAPE_MIME ? shape : ''), dropEffect: 'none' } });
  return e;
};
const edgePath = (ed: DiagramEditor, from: string, to: string): Element => [...ed.dom.querySelectorAll('.md-dg-hit')]
  .find((p) => p.previousElementSibling?.getAttribute('data-id')?.startsWith(`L_${from}_${to}_`))!;

describe('inspector visibility and header', () => {
  it('the inspector shows only while a step or link is selected', async () => {
    const { ed } = setup();
    await ed.rendered;
    const insp = ed.dom.querySelector<HTMLElement>('.md-dg-inspector')!;
    expect(insp.hidden).toBe(true);
    click(node(ed, 'q'));
    expect(insp.hidden).toBe(false);
    click(canvas(ed));
    expect(insp.hidden).toBe(true);
  });

  it('the toolbar has the nine everyday symbols with names, then More shapes; clicking one adds after the selection', async () => {
    const { ed, emitted } = setup(SRC, 'b');
    await ed.rendered;
    const tools = [...ed.dom.querySelectorAll<HTMLButtonElement>('.md-dg-tools button')];
    expect(tools.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Add Start / End', 'Add Process', 'Add Decision', 'Add Subprocess', 'Add Manual step', 'Add Wait', 'Add Data I/O', 'Add Document',
      'Add Database', 'More shapes']);
    expect(tools.slice(0, 9).every((b) => b.draggable && b.title && b.querySelector('svg')?.namespaceURI === 'http://www.w3.org/2000/svg')).toBe(true);
    tools[7].click(); // Document
    expect(emitted.length).toBe(1);
    expect(lines(emitted[0]).filter((l) => !lines(SRC).includes(l)).map((l) => l.trim())).toEqual([`${ed.selected}@{ shape: doc, label: "New step" }`, `b --> ${ed.selected}`]);
  });

  it('More shapes: search over all 53 shapes by family, Escape closes, nothing written until a pick', async () => {
    const { ed, emitted } = setup(SRC);
    await ed.rendered;
    ed.dom.querySelector<HTMLButtonElement>('.md-dg-morebtn')!.click();
    const pop = ed.dom.querySelector<HTMLElement>('.md-dg-pop')!;
    expect(pop.querySelectorAll('.md-dg-pick').length).toBe(SHAPES.length);
    expect(pop.querySelectorAll('.md-dg-picker-head').length).toBe(Object.keys(FAMILIES).length);
    const search = pop.querySelector<HTMLInputElement>('.md-dg-search')!;
    expect(document.activeElement).toBe(search);
    search.value = 'database';
    search.dispatchEvent(new Event('input'));
    expect([...pop.querySelectorAll<HTMLElement>('.md-dg-pick:not([hidden])')].map((b) => b.dataset.shape)).toEqual(['cyl']);
    press(search, 'Escape');
    expect(ed.dom.querySelector('.md-dg-pop')).toBeNull();
    expect(emitted).toEqual([]);
    ed.dom.querySelector<HTMLButtonElement>('.md-dg-morebtn')!.click();
    ed.dom.querySelector<HTMLButtonElement>('.md-dg-pop .md-dg-pick[data-shape="hex"]')!.click();
    expect(emitted.length).toBe(1);
    expect(emitted[0]).toContain('{{"New step"}}');
  });
});

describe('quick-add handles', () => {
  it('a decision gets Yes and No handles; "+ No" adds a Process on the No branch in one edit', async () => {
    const { ed, emitted } = setup(SRC);
    await ed.rendered;
    click(node(ed, 'q'));
    const plus = [...ed.dom.querySelectorAll<HTMLButtonElement>('.md-dg-plus')];
    expect(plus.map((b) => b.dataset.label)).toEqual(['Yes', 'No']);
    expect(emitted).toEqual([]);
    plus[1].click();
    expect(emitted.length).toBe(1);
    const id = ed.selected!;
    expect(lines(emitted[0]).filter((l) => !lines(SRC).includes(l)).map((l) => l.trim())).toEqual([`${id}["New step"]`, `q -->|No| ${id}`]);
  });

  it('a step gets one handle; its caret opens the mini menu (5 symbols + More), picking adds that symbol', async () => {
    const { ed, emitted } = setup(SRC, 'b');
    await ed.rendered;
    ed.select('b');
    expect(ed.dom.querySelectorAll('.md-dg-plus').length).toBe(1);
    ed.dom.querySelector<HTMLButtonElement>('.md-dg-caret')!.click();
    const items = [...ed.dom.querySelectorAll<HTMLButtonElement>('.md-dg-pop .md-dg-quick button')];
    expect(items.map((b) => b.dataset.shape ?? b.textContent)).toEqual(['rect', 'diam', 'stadium', 'doc', 'cyl', 'More shapes…']);
    expect(emitted).toEqual([]);
    items[1].click();
    expect(emitted.length).toBe(1);
    expect(emitted[0]).toContain(`${ed.selected}{"New step"}`);
    expect(ed.dom.querySelector('.md-dg-pop')).toBeNull();
  });

  it('Shift+Enter adds a Decision after the selected step', async () => {
    const { ed, emitted } = setup(SRC, 'b');
    await ed.rendered;
    press(canvas(ed), 'Enter', { shiftKey: true });
    expect(emitted.length).toBe(1);
    expect(emitted[0]).toContain(`b --> ${ed.selected}`);
    expect(emitted[0]).toContain(`${ed.selected}{"New step"}`);
  });
});

describe('links and drops', () => {
  it('clicking a link selects it (no edit); Insert step here splits it in one edit', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    click(edgePath(ed, 'q', 'b'));
    expect(ed.selectedEdge).not.toBeNull();
    expect(ed.dom.querySelector('.md-dg-route')!.textContent).toBe('Approved? → Ship');
    expect(emitted).toEqual([]);
    [...ed.dom.querySelectorAll('button')].find((b) => b.textContent === 'Insert step here')!.click();
    expect(emitted.length).toBe(1);
    const id = ed.selected!;
    expect(emitted[0]).toContain(`q -->|No| ${id}`);
    expect(emitted[0]).toContain(`${id} --> b`);
    expect(emitted[0]).not.toMatch(/q -->\|No\| b/);
  });

  it('drag-over only highlights; a drop on a step adds after it, on a link inserts, on empty canvas adds a free step', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    node(ed, 'a').dispatchEvent(dragEvent('dragover', 'cyl'));
    expect(ed.dom.querySelector('.md-dg-drop')).not.toBeNull();
    expect(emitted).toEqual([]);
    node(ed, 'a').dispatchEvent(dragEvent('drop', 'cyl'));
    expect(emitted.length).toBe(1);
    expect(emitted[0]).toContain(`a --> ${ed.selected}`);
    await ed.rendered;
    edgePath(ed, 'q', 'b').dispatchEvent(dragEvent('drop', 'rect'));
    expect(emitted.length).toBe(2);
    expect(emitted[1]).toContain(`q -->|No| ${ed.selected}`);
    await ed.rendered;
    canvas(ed).dispatchEvent(dragEvent('drop', 'doc'));
    expect(emitted.length).toBe(3);
    const added = lines(emitted[2]).filter((l) => !lines(emitted[1]).includes(l));
    expect(added.map((l) => l.trim())).toEqual([`${ed.selected}@{ shape: doc, label: "New step" }`]);
  });

  it('a drop of something that is not a toolbar symbol is ignored', async () => {
    const { ed, emitted } = setup();
    await ed.rendered;
    const e = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], getData: () => '' } });
    canvas(ed).dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    expect(emitted).toEqual([]);
  });
});

describe('empty diagram', () => {
  it('shows Add first step with three symbols; one click adds the first step', async () => {
    const { ed, emitted } = setup('flowchart TD');
    await ed.rendered;
    const btns = [...ed.dom.querySelectorAll<HTMLButtonElement>('.md-dg-first button')];
    expect(btns.map((b) => b.dataset.shape)).toEqual(['stadium', 'rect', 'diam']);
    btns[1].click();
    expect(emitted.length).toBe(1);
    expect(ed.dom.querySelector('.md-dg-first')).toBeNull();
  });
});
