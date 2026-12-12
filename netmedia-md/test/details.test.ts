// /toggle: `<details>` blocks parse to an editable node, serialize canonically, keep their bytes when untouched,
// and the chevron / summary keys behave (jsdom editor, as in minimalDiff.test.ts).
import { afterEach, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Editor } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';
import { extensions } from '../src/webview/markdown/schema';
import { composeBody, parse, sourceMap, splitFrontmatter, toMarkdown } from '../src/webview/markdown/markdown';
import { insertToggle } from '../src/webview/markdown/nodes/details';

const fx = (n: string) => readFileSync(join(__dirname, 'fixtures', n), 'utf8');
const types = (json: JSONContent) => (json.content ?? []).map((n) => n.type);

const editors: Editor[] = [];
afterEach(() => { for (const e of editors.splice(0)) e.destroy(); });

function open(md: string) {
  const element = document.createElement('div');
  document.body.append(element);
  const ed = new Editor({ element, extensions: extensions(), content: '' });
  editors.push(ed);
  const { body } = splitFrontmatter(md);
  ed.chain().setMeta('addToHistory', false).setContent(parse(body), { emitUpdate: false }).run();
  const map = sourceMap(body, ed.state.doc);
  let updates = 0;
  ed.on('update', () => updates++);
  return { ed, save: () => composeBody(ed.state.doc, map).text, updates: () => updates };
}

/** Position just inside the end of the first textblock whose text is exactly `text`. */
function endOf(ed: Editor, text: string): number {
  let at = -1;
  ed.state.doc.descendants((n, p) => {
    if (at < 0 && n.isTextblock && n.textContent === text) at = p + 1 + n.content.size;
    return at < 0;
  });
  if (at < 0) throw new Error(`no textblock "${text}"`);
  return at;
}

const caret = (ed: Editor, pos: number) => ed.commands.setTextSelection(pos);
const press = (ed: Editor, key: string, shiftKey = false) =>
  ed.view.someProp('handleKeyDown', (f) => f(ed.view, new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true })));

describe('details: parse', () => {
  it('well-formed forms become details nodes with summary, body and open', () => {
    const doc = parse(fx('60-details.md'));
    const details = doc.content!.filter((n) => n.type === 'details');
    expect(details).toHaveLength(7);
    expect(details.map((d) => d.attrs?.open)).toEqual([false, true, false, false, false, false, false]);
    expect(details[0].content!.map((n) => n.type)).toEqual(['detailsSummary', 'detailsContent']);
    expect(types(details[0].content![1])).toEqual(['paragraph', 'bulletList', 'codeBlock']);
    expect(types(details[5].content![1])).toEqual(['paragraph', 'details', 'paragraph']); // nested
    const summary = details[4].content![0].content!;
    expect(summary.some((n) => n.marks?.some((m) => m.type === 'bold'))).toBe(true);
    expect(summary.some((n) => n.marks?.some((m) => m.type === 'code'))).toBe(true);
    expect(summary.some((n) => n.type === 'rawInline' && n.attrs?.html === '<b>')).toBe(true);
  });

  it('malformed forms stay raw and save verbatim', () => {
    const src = fx('61-details-raw.md');
    const doc = parse(src);
    expect(JSON.stringify(doc)).not.toContain('"details"');
    expect(toMarkdown(src)).toBe(src);
  });

  it('a </details> line inside a fenced code block does not close the toggle', () => {
    const doc = parse('<details>\n<summary>S</summary>\n\n```\n</details>\n```\n\n</details>\n');
    expect(types(doc)).toEqual(['details']);
    expect(types(doc.content![0].content![1])).toEqual(['codeBlock']);
  });
});

describe('details: serialize', () => {
  it('writes the canonical form', () => {
    expect(toMarkdown('<details>\n<summary>S</summary>\nBody\n</details>\n')).toBe('<details>\n<summary>S</summary>\n\nBody\n\n</details>\n');
    expect(toMarkdown('<details open><summary>S</summary>\n\nBody\n\n</details>\n')).toBe('<details open>\n<summary>S</summary>\n\nBody\n\n</details>\n');
    expect(toMarkdown('<DETAILS OPEN>\n  <summary>S</summary>\n\nBody\n\n  </details>\n')).toBe('<details open>\n<summary>S</summary>\n\nBody\n\n</details>\n');
  });

  it('summary marks serialize as markdown inline and survive a round trip', () => {
    const md = '<details>\n<summary>**bold** *italic* `code` ~~gone~~</summary>\n\nBody\n\n</details>\n';
    expect(toMarkdown(md)).toBe(md);
    const special = '<details>\n<summary>a < b & c_d *e*</summary>\n\nBody\n\n</details>\n';
    const once = toMarkdown(special);
    expect(toMarkdown(once)).toBe(once);
    expect(once).toMatch(/<summary>a &lt; b &amp; c_d \*e\*<\/summary>/);
  });

  it('an empty body round-trips', () => {
    const md = '<details>\n<summary>S</summary>\n\n</details>\n';
    expect(toMarkdown(md)).toBe(md);
    expect(types(parse(md).content![0].content![1])).toEqual(['paragraph']);
  });
});

describe('details: minimal-diff saves', () => {
  it('editing another block keeps every toggle byte-exact, including non-canonical spacing', () => {
    const src = fx('60-details.md');
    const d = open(src);
    expect(d.save()).toBe(src);
    d.ed.view.dispatch(d.ed.state.tr.insertText('!', endOf(d.ed, 'Text after the toggles.')));
    expect(d.save()).toBe(src.replace('Text after the toggles.', 'Text after the toggles.!'));
  });

  it('editing inside one toggle rewrites only that toggle', () => {
    const src = fx('60-details.md');
    const d = open(src);
    d.ed.view.dispatch(d.ed.state.tr.insertText('!', endOf(d.ed, 'Tight body paragraph.')));
    const expected = src.replace(
      '<summary>No blank line after the summary</summary>\nTight body paragraph.\n</details>',
      '<summary>No blank line after the summary</summary>\n\nTight body paragraph.!\n\n</details>',
    );
    expect(d.save()).toBe(expected);
    expect(d.save()).toContain('<details><summary>Summary on the opening line</summary>'); // its neighbour is untouched
  });

  it('typing in the summary writes the canonical summary line', () => {
    const d = open('Intro\n\n<details>\n<summary>Steps</summary>\n\nBody\n\n</details>\n');
    d.ed.view.dispatch(d.ed.state.tr.insertText(' **now**', endOf(d.ed, 'Steps')));
    expect(d.save()).toBe('Intro\n\n<details>\n<summary>Steps \\*\\*now\\*\\*</summary>\n\nBody\n\n</details>\n');
  });
});

describe('details: editor', () => {
  const SRC = 'Intro\n\n<details>\n<summary>Steps</summary>\n\nBody\n\n</details>\n\nAfter\n';
  const chevron = (ed: Editor) => ed.view.dom.querySelector<HTMLButtonElement>('.md-details-chevron')!;

  it('starts collapsed without `open`, expanded with it; the chevron toggles view state only', () => {
    const d = open(SRC);
    const btn = chevron(d.ed);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(btn.getAttribute('aria-label')).toBe('Expand');
    const before = d.ed.state.doc;
    btn.click();
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    expect(btn.getAttribute('aria-label')).toBe('Collapse');
    btn.click();
    expect(d.ed.state.doc).toBe(before);
    expect(d.updates()).toBe(0);
    expect(d.save()).toBe(SRC);
    const o = open(SRC.replace('<details>', '<details open>'));
    expect(chevron(o.ed).getAttribute('aria-expanded')).toBe('true');
  });

  it('collapsing with the caret in the body moves it to the summary end', () => {
    const d = open(SRC);
    chevron(d.ed).click(); // expand
    caret(d.ed, endOf(d.ed, 'Body'));
    chevron(d.ed).click(); // collapse
    expect(d.ed.state.selection.from).toBe(endOf(d.ed, 'Steps'));
    expect(d.updates()).toBe(0);
  });

  it('Enter at the end of the summary moves into the body (and expands it)', () => {
    const d = open('<details>\n<summary>Steps</summary>\n\n</details>\n');
    caret(d.ed, endOf(d.ed, 'Steps'));
    expect(press(d.ed, 'Enter')).toBe(true);
    expect(chevron(d.ed).getAttribute('aria-expanded')).toBe('true');
    expect(d.ed.state.selection.$from.parent.type.name).toBe('paragraph');
    expect(d.ed.state.selection.$from.node(-1).type.name).toBe('detailsContent');
    expect(d.ed.state.doc.child(0).child(1).childCount).toBe(1); // reused the empty paragraph
  });

  it('Enter in the middle of the summary moves the rest into a new first body block', () => {
    const d = open(SRC);
    caret(d.ed, endOf(d.ed, 'Steps') - 2);
    press(d.ed, 'Enter');
    expect(d.save()).toBe('Intro\n\n<details>\n<summary>Ste</summary>\n\nps\n\nBody\n\n</details>\n\nAfter\n');
  });

  it('Shift-Enter in the summary is swallowed (one line)', () => {
    const d = open(SRC);
    caret(d.ed, endOf(d.ed, 'Steps'));
    expect(press(d.ed, 'Enter', true)).toBe(true);
    expect(d.save()).toBe(SRC);
  });

  it('Backspace at the start of the summary unwraps without losing content', () => {
    const d = open(SRC);
    caret(d.ed, endOf(d.ed, 'Steps') - 5);
    expect(press(d.ed, 'Backspace')).toBe(true);
    expect(d.save()).toBe('Intro\n\nSteps\n\nBody\n\nAfter\n');
    const e = open('<details>\n<summary></summary>\n\nBody\n\n</details>\n');
    caret(e.ed, 2);
    expect(press(e.ed, 'Backspace')).toBe(true);
    expect(e.save()).toBe('Body\n');
  });

  it('insertToggle replaces the empty block, selects "Toggle", starts expanded and saves canonically', () => {
    const d = open('Intro\n');
    d.ed.view.dispatch(d.ed.state.tr.insert(d.ed.state.doc.content.size, d.ed.schema.nodes.paragraph.create()));
    insertToggle(d.ed, d.ed.state.doc.content.size - 1);
    const { from, to } = d.ed.state.selection;
    expect(d.ed.state.doc.textBetween(from, to)).toBe('Toggle');
    expect(d.ed.state.doc.child(1).type.name).toBe('details');
    expect(d.ed.state.doc.child(0).textContent).toBe('Intro');
    expect(chevron(d.ed).getAttribute('aria-expanded')).toBe('true');
    const md = composeBody(d.ed.state.doc).text;
    expect(md).toBe('Intro\n\n<details>\n<summary>Toggle</summary>\n\n</details>\n');
    expect(toMarkdown(md)).toBe(md);
  });

  it('insertToggle after a non-empty block inserts below it', () => {
    const d = open('Intro\n');
    insertToggle(d.ed, endOf(d.ed, 'Intro'));
    expect(d.ed.state.doc.child(0).textContent).toBe('Intro');
    expect(d.ed.state.doc.child(1).type.name).toBe('details');
  });
});
