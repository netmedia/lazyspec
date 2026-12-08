// The "/" menu's Diagram entries and the mermaid preview block's visual mode, in a real Tiptap editor (jsdom, no mermaid
// bundle, so renders fail and only the model-driven parts are checked): filter, inserted text, opens in visual mode with the
// first step selected, Edit diagram only for flowcharts, opening never writes, one visual edit = one undoable transaction.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { Editor, Extension } from '@tiptap/core';

vi.hoisted(() => { (globalThis as any).acquireVsCodeApi = () => ({ postMessage: () => {} }); });

import { commands } from '../src/webview/menus/slash';
import { filterItems } from '../src/webview/menus/popup';
import { MermaidView } from '../src/webview/preview/mermaid';
import { previewBlock, type VisualControl } from '../src/webview/preview/previewBlock';
import { STARTER, TEMPLATES, insertDiagram } from '../src/webview/diagram/index';
import { readLayout } from '../src/webview/diagram/model/layout';
import { parseFlowchart } from '../src/webview/diagram/model/parse';
import { parse, serialize } from '../src/webview/markdown/markdown';
import { extensions } from '../src/webview/markdown/schema';

Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const host = { saveImage: () => {}, listPages: async () => [], listImages: async () => [], listLinkTargets: async () => [] };
const editors: Editor[] = [];
function editorFor(md: string, diagrams = MermaidView) {
  const e = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: [...extensions(), diagrams], content: '' });
  e.commands.setContent(parse(md), { emitUpdate: false });
  editors.push(e);
  return e;
}
const md = (e: Editor) => serialize(e.getJSON());
afterEach(() => { editors.splice(0).forEach((e) => { const host = e.view.dom.parentElement; e.destroy(); host?.remove(); }); });

describe('/ menu Diagram entries', () => {
  const all = commands(host, document.createElement('input'));

  it('"/di" finds both Divider and Diagram, then the Diagram templates', () => {
    const titles = filterItems(all, 'di').map((c) => c.title);
    expect(titles).toEqual(expect.arrayContaining(['Divider', 'Diagram', ...TEMPLATES.map((t) => t.title)]));
    expect(titles.indexOf('Diagram')).toBeLessThan(titles.indexOf(TEMPLATES[0].title));
    for (const q of ['diagram', 'flowchart', 'flow', 'mermaid', 'process', 'chart']) {
      expect(filterItems(all, q).map((c) => c.title), q).toContain('Diagram');
    }
    const d = all.find((c) => c.title === 'Diagram')!;
    expect(d.desc).toBe('Flowchart you edit visually.');
    expect(d.hint).toBe('```mermaid');
    expect(d.section).toBe('Diagrams: Process and flow');
  });

  it('inserts the starter block and opens it in visual mode with the first step selected', () => {
    const e = editorFor('');
    all.find((c) => c.title === 'Diagram')!.run(e, 1); // inside the empty paragraph
    expect(md(e)).toContain('```mermaid\nflowchart TD\n    start(["Start"]) --> step["First step"] --> done(["End"])\n```');
    expect(STARTER.text).toBe('flowchart TD\n    start(["Start"]) --> step["First step"] --> done(["End"])');
    const block = e.view.dom.querySelector('.md-mermaid-block')!;
    expect(block.classList.contains('md-preview-visual-mode')).toBe(true);
    expect(block.querySelector<HTMLInputElement>('.md-dg-label')?.value).toBe('First step');
  });

  it('templates insert their own flowchart', () => {
    const e = editorFor('');
    insertDiagram(e, 1, TEMPLATES[1]);
    expect(md(e)).toContain('```mermaid\n' + TEMPLATES[1].text + '\n```');
  });

  it.each(['Sequence', 'Entity relationship', 'Class', 'State', 'Gantt'])('inserts the %s starter and opens the document source at it', (kind) => {
    const e = editorFor('');
    const title = `Diagram: ${kind}`;
    const action = filterItems(all, kind).find((item) => item.title === title)!;
    const template = TEMPLATES.find((item) => item.title === title)!;
    const asked: number[] = [];
    const listen = (ev: Event) => asked.push((ev as CustomEvent<number>).detail);
    window.addEventListener('md-source-at', listen);
    action.run(e, 1);
    window.removeEventListener('md-source-at', listen);

    const block = e.view.dom.querySelector('.md-mermaid-block')!;
    expect(asked).toEqual([0]); // the document's markdown beside, at the new block
    expect(block.classList.contains('editing')).toBe(false);
    expect(block.classList.contains('md-preview-visual-mode')).toBe(false);
    expect(e.state.selection.$head.parent.type.name).not.toBe('codeBlock');
    expect(md(e)).toBe('```mermaid\n' + template.text + '\n```\n\n');
  });

  it('offers one complete, positioned template per Nava overview', () => {
    const results = filterItems(all, 'nava');
    expect(results).toHaveLength(2);
    const counts = [25, 31];
    for (const [i, result] of results.entries()) {
      const editor = editorFor('');
      result.run(editor, 1);
      const text = editor.state.doc.firstChild!.textContent;
      const parsed = parseFlowchart(text);
      if (!parsed.ok) throw new Error(parsed.reason);
      const { nodes, edges } = parsed.graph;
      const layout = readLayout(text);
      expect(nodes).toHaveLength(counts[i]);
      expect(layout.nodes.size).toBe(nodes.length);
      for (const id of layout.bends.keys()) {
        expect(edges.find((edge) => edge.id === id)?.curve).toBeTruthy();
      }
      expect(edges).toEqual(expect.arrayContaining([
        expect.objectContaining({ from: 'reserve', to: 'cart' }),
        expect.objectContaining({ from: 'retry_screen', to: 'card_entry', kind: 'dotted' }),
        expect.objectContaining({ from: 'record_payment', to: 'receipt' }),
      ]));
      expect(editor.view.dom.querySelector('.md-preview-visual-mode')).not.toBeNull();
    }
  });

});

describe('mermaid block visual mode', () => {
  const FLOW = '```mermaid\nflowchart TD\n    a["One"] --> b["Two"]\n```\n';

  it('offers Edit diagram only for flowcharts the editor understands', () => {
    const e = editorFor(FLOW + '\n```mermaid\nsequenceDiagram\n    A->>B: hi\n```\n');
    const [flow, seq] = [...e.view.dom.querySelectorAll<HTMLElement>('.md-mermaid-block')];
    expect(flow.querySelector<HTMLButtonElement>('.md-preview-edit')!.hidden).toBe(false);
    expect(seq.querySelector<HTMLButtonElement>('.md-preview-edit')!.hidden).toBe(true);
  });

  it('keeps Source reachable during loading and after a failed render; it opens the document source, never the block', async () => {
    const e = editorFor('Begin\n\n```mermaid\ninvalid diagram\n```\n');
    const before = md(e);
    const block = e.view.dom.querySelector('.md-mermaid-block')!;
    const source = block.querySelector<HTMLButtonElement>('.md-preview-source')!;
    const zoom = block.querySelector<HTMLButtonElement>('.md-preview-zoom')!;
    const status = block.querySelector<HTMLElement>('.md-preview-msg')!;
    expect(source.closest('[hidden]')).toBeNull();
    expect(source.getAttribute('aria-label')).toBe('Source');
    expect(zoom.hidden).toBe(true);
    await vi.waitFor(() => expect(status.textContent).toMatch(/renderer is not available/));
    expect(status.hidden).toBe(false);
    const asked: number[] = [];
    const listen = (ev: Event) => asked.push((ev as CustomEvent<number>).detail);
    window.addEventListener('md-source-at', listen);
    source.click();
    window.removeEventListener('md-source-at', listen);
    expect(asked).toEqual([e.state.doc.child(0).nodeSize]); // the block's position: the document source opens there
    expect(block.classList.contains('editing')).toBe(false);
    expect(source.getAttribute('aria-label')).toBe('Source');
    expect(md(e)).toBe(before);
  });

  it('preserves the last SVG while awaiting a revision and ignores superseded renders', async () => {
    const runs: { el: HTMLElement; previous?: SVGSVGElement; resolve(error: string | null): void }[] = [];
    const pending = vi.fn();
    const artworkChanged = vi.fn();
    let controls!: VisualControl;
    const { plugin } = previewBlock({
      name: 'mermaid', type: 'codeBlock', matches: () => true, showSource: () => {},
      render: (el, _node, previous) => new Promise(resolve => { runs.push({ el, previous: previous?.svg, resolve }); }),
      visual: {
        label: 'Edit diagram', available: () => true,
        open(_text, ctl) {
          controls = ctl;
          return {
            dom: document.createElement('div'), focus() {}, setText() {}, destroy() {}, beforeArtworkChange() {},
            setArtworkPending: pending, artworkChanged,
          };
        },
      },
    });
    const e = editorFor(FLOW, Extension.create({ addProseMirrorPlugins: () => [plugin] }));
    const block = e.view.dom.querySelector('.md-mermaid-block')!;
    const resolveSvg = async (index: number) => {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      Object.defineProperty(svg, 'viewBox', { value: { baseVal: { width: 24, height: 12 } } });
      runs[index].el.append(svg);
      runs[index].resolve(null);
      await Promise.resolve();
      return svg;
    };
    const svg = await resolveSvg(0);
    block.querySelector<HTMLButtonElement>('.md-preview-edit')!.click();
    expect(artworkChanged).toHaveBeenLastCalledWith(null);
    controls.onText('flowchart TD\n    a[Second]');
    controls.onText('flowchart TD\n    a[Third]');
    expect(pending).toHaveBeenCalled();
    expect(runs.slice(1).map(run => run.previous)).toEqual([svg, svg]);
    await resolveSvg(1);
    expect(block.querySelector('.md-preview-artwork > svg')).toBe(svg);
    expect(artworkChanged).toHaveBeenCalledTimes(1);
    const diagnostic = "Parse error on line 2:\n...bad shape\nExpecting 'SQE', 'DOUBLECIRCLEEND', got 'PS'";
    runs[2].resolve(diagnostic);
    await Promise.resolve();
    expect(block.querySelector('.md-preview-artwork > svg')).toBe(svg);
    expect(block.querySelector<HTMLElement>('.md-preview-stale-label')!.hidden).toBe(false);
    expect(block.querySelector('.md-preview-msg [role="status"]')?.textContent).toContain('Check line 2 in Source');
    expect(block.querySelector('.md-preview-msg [role="status"]')?.textContent).not.toContain('DOUBLECIRCLEEND');
    const details = block.querySelector<HTMLDetailsElement>('.md-preview-diagnostics')!;
    expect(details.open).toBe(false);
    details.querySelector('summary')!.click();
    expect(details.open).toBe(true);
    expect(details.querySelector('.md-preview-raw-error')?.textContent).toBe(diagnostic);
    expect(artworkChanged).toHaveBeenLastCalledWith(diagnostic);

    controls.onText('flowchart TD\n    a[Recovered]');
    const recovered = await resolveSvg(3);
    expect(block.querySelector('.md-preview-artwork > svg')).toBe(recovered);
    expect(block.querySelector<HTMLElement>('.md-preview-msg')!.hidden).toBe(true);
    expect(artworkChanged).toHaveBeenLastCalledWith(null);
  });

  it('opens one visual editor per document and returns focus to the active block', () => {
    const e = editorFor(FLOW + '\n' + FLOW);
    const before = md(e);
    const [first, second] = [...e.view.dom.querySelectorAll('.md-mermaid-block')];
    const edit = (block: Element) => block.querySelector<HTMLButtonElement>('.md-preview-edit')!;
    edit(first).click();
    expect(first.classList.contains('md-preview-visual-mode')).toBe(true);
    edit(second).click();
    expect(first.classList.contains('md-preview-visual-mode')).toBe(false);
    expect(second.classList.contains('md-preview-visual-mode')).toBe(true);
    expect(e.view.dom.querySelectorAll('.md-mermaid-block.editing')).toHaveLength(0);
    expect(document.activeElement).toBe(second.querySelector('.md-preview-render'));
    second.querySelector<HTMLButtonElement>('.md-dg-primary')!.click();
    expect(document.activeElement).toBe(edit(second));
    expect(md(e)).toBe(before);
  });

  it('never opens a block\'s markdown in the page: a caret placed inside is moved out, arrows step over the block', () => {
    const e = editorFor('Before\n\n' + FLOW + '\nAfter');
    const before = md(e);
    const block = e.view.dom.querySelector<HTMLElement>('.md-mermaid-block')!;
    let blockPos = -1;
    e.state.doc.forEach((n, off) => { if (n.type.name === 'codeBlock') blockPos = off; });
    e.commands.setTextSelection(blockPos + 5); // e.g. a click in a gap, undo or a search jump
    const $h = e.state.selection.$head;
    expect($h.parent.type.name).not.toBe('codeBlock');
    expect(block.classList.contains('editing')).toBe(false);
    // from the end of "Before", ArrowDown goes past the diagram to "After"
    e.commands.setTextSelection(1 + 'Before'.length);
    e.view.someProp('handleKeyDown', (f) => f(e.view, new KeyboardEvent('keydown', { key: 'ArrowDown' })));
    expect(e.state.selection.$head.parent.textContent).toBe('After');
    // the editor's Source leaves visual mode and asks for the document source; the page keeps the drawing
    block.querySelector<HTMLButtonElement>('.md-preview-edit')!.click();
    let asked = 0;
    const listen = () => { asked++; };
    window.addEventListener('md-source-at', listen);
    block.querySelector<HTMLButtonElement>('.md-dg-bar [aria-label="Edit the diagram source"]')!.click();
    window.removeEventListener('md-source-at', listen);
    expect(asked).toBe(1);
    expect(block.classList.contains('md-preview-visual-mode')).toBe(false);
    expect(block.classList.contains('editing')).toBe(false);
    expect(md(e)).toBe(before);
  });

  it('opening and closing never writes; one visual edit is one undoable transaction', () => {
    const e = editorFor(FLOW);
    const before = md(e);
    let changes = 0;
    e.on('update', () => { changes++; });
    const block = e.view.dom.querySelector<HTMLElement>('.md-mermaid-block')!;
    block.querySelector<HTMLButtonElement>('.md-preview-edit')!.click();
    expect(block.classList.contains('md-preview-visual-mode')).toBe(true);
    block.querySelector<HTMLButtonElement>('.md-dg-primary')!.click(); // Done
    expect(block.classList.contains('md-preview-visual-mode')).toBe(false);
    expect(changes).toBe(0);
    expect(md(e)).toBe(before);

    block.dispatchEvent(new CustomEvent('md-diagram-open', { detail: { select: 'b' } }));
    const label = block.querySelector<HTMLInputElement>('.md-dg-label')!;
    expect(label.value).toBe('Two');
    label.value = 'Second';
    label.dispatchEvent(new Event('change'));
    expect(changes).toBe(1);
    expect(md(e)).toBe(before.replace('b["Two"]', 'b["Second"]'));
    e.commands.undo();
    expect(md(e)).toBe(before);
    // the open editor followed the undo without writing again
    expect(block.querySelector<HTMLInputElement>('.md-dg-label')!.value).toBe('Two');
    expect(changes).toBe(2);
  });
});
