// The incremental alert/footnote/code-label decorations must equal a full rebuild after every kind of edit.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Editor } from '@tiptap/core';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import type { DecorationSet } from '@tiptap/pm/view';
import { alertsKey, fullDecorations, softBreakParser } from './decorations';
import { docFromJSON, parse, splitFrontmatter } from './markdown';
import { refAt } from '../preview/footnoteHover';
import { extensions } from './schema';

const dir = join(__dirname, '../../../test/fixtures');
const fixtures = readdirSync(dir).filter((f) => f.endsWith('.md')).sort();
const flat = (set: DecorationSet | undefined) =>
  (set?.find() ?? []).map((d: any) => `${d.from}-${d.to} ${JSON.stringify(d.type.attrs)}`).sort();

it('locates the footnote caret after inline atoms using document positions', () => {
  const doc = docFromJSON(parse('<kbd>Cmd</kbd> ![X](x.png) [^1]'));
  let end = 0;
  doc.descendants((node, pos) => {
    if (node.text?.endsWith('[^1]')) end = pos + node.nodeSize;
  });
  expect(end).toBeGreaterThan(0);
  expect(refAt(doc, end)).toBe('1');
});

/** Small deterministic PRNG so failures reproduce. */
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}

function textblockPositions(state: EditorState): number[] {
  const out: number[] = [];
  state.doc.descendants((n, pos) => { if (n.isTextblock) out.push(pos + 1, pos + 1 + n.content.size); return true; });
  return out;
}

const OPS: ((s: EditorState, r: () => number) => Transaction)[] = [
  (s, r) => { const ps = textblockPositions(s); return s.tr.insertText(r() < 0.5 ? ' see[^n]' : 'x', ps[Math.floor(r() * ps.length)]); },
  (s, r) => { const ps = textblockPositions(s).filter((_, i) => i % 2 === 0); return s.tr.insertText('[!TIP]', ps[Math.floor(r() * ps.length)]); },
  (s, r) => { const a = Math.floor(r() * s.doc.content.size); return s.tr.delete(a, Math.min(s.doc.content.size, a + 1 + Math.floor(r() * 40))); },
  (s, r) => { const ps = textblockPositions(s); return s.tr.split(ps[Math.floor(r() * ps.length)]); },
  (s, r) => {
    const code: number[] = [];
    s.doc.descendants((n, pos) => { if (n.type.name === 'codeBlock') code.push(pos); return true; });
    return code.length ? s.tr.setNodeMarkup(code[Math.floor(r() * code.length)], undefined, { language: r() < 0.5 ? 'js' : null }) : s.tr;
  },
];

describe('incremental decorations equal a full rebuild', () => {
  it.each(fixtures)('%s: 40 random edits', (name) => {
    const body = splitFrontmatter(readFileSync(join(dir, name), 'utf8')).body.replace(/\r\n/g, '\n');
    const ed = new Editor({ element: document.createElement('div'), extensions: extensions(), content: parse(body) });
    let state = ed.state; // mounted (jsdom) editor: schema-checked doc and the real plugin list
    expect(flat(alertsKey.getState(state))).toEqual(flat(fullDecorations(state.doc)));
    const r = rng(name.length * 7919);
    let applied = 0;
    for (let i = 0; i < 40; i++) {
      // an edit the schema rejects (some parsed docs are not schema-valid, e.g. a top-level inline image) is skipped
      try { state = state.apply(OPS[Math.floor(r() * OPS.length)](state, r)); } catch { continue; }
      applied++;
      expect(flat(alertsKey.getState(state)), `${name} after edit ${i}`).toEqual(flat(fullDecorations(state.doc)));
    }
    let valid = true;
    try { ed.state.doc.check(); } catch { valid = false; } // a parsed doc the schema rejects takes no edits at all
    if (valid) expect(applied).toBeGreaterThan(20);
    ed.destroy();
  });
});

describe('soft line breaks', () => {
  it('decorate every newline in prose (marks included), never in code blocks; hard breaks are <br> nodes', () => {
    // the parser already folds a newline inside a `code span` into a space (CommonMark), so it is not a soft break
    const body = 'one\ntwo `a\nb` **three\nfour**\n\nhard  \nbreak\n\n```\nx\ny\n```\n';
    const ed = new Editor({ element: document.createElement('div'), extensions: extensions(), content: parse(body) });
    const doc = ed.state.doc;
    const soft = (alertsKey.getState(ed.state)?.find() ?? []).filter((d: any) => d.type.attrs?.class === 'md-softbreak');
    expect(soft.map((d) => doc.textBetween(d.from, d.to))).toEqual(['\n', '\n']);
    expect(soft.map((d) => doc.resolve(d.from).parent.type.name)).toEqual(['paragraph', 'paragraph']);
    ed.destroy();
  });

  it('typing re-reads keep a soft break as text; paste (parseSlice) still parses as before', () => {
    const ed = new Editor({ element: document.createElement('div'), extensions: extensions(), content: '' });
    const p = document.createElement('p');
    p.textContent = 'JSONZ\nboolean';
    const reread = softBreakParser(ed.schema).parse(p, { preserveWhitespace: true });
    expect(reread.textContent).toBe('JSONZ\nboolean');
    let hard = 0;
    reread.descendants((n) => { if (n.type.name === 'hardBreak') hard++; });
    expect(hard).toBe(0);
    const pasted = softBreakParser(ed.schema).parseSlice(p, { preserveWhitespace: true });
    expect(pasted.content.textBetween(0, pasted.content.size)).not.toContain('\n');
    ed.destroy();
  });
});

it('keeps fenced-code labels on the live node as the language changes', () => {
  const editor = new Editor({ element: document.createElement('div'), extensions: extensions(), content: parse('```ts\nconst n = 1\n```') });
  try {
    expect(editor.view.dom.querySelector('pre')?.dataset.lang).toBe('TypeScript');
    expect(editor.getHTML()).toContain('<pre><code class="language-ts">');
    expect(editor.getHTML()).not.toContain('data-lang');
    editor.view.dispatch(editor.state.tr.setNodeMarkup(0, undefined, {language: 'sh'}));
    const pre = editor.view.dom.querySelector('pre')!;
    expect(pre.dataset.lang).toBe('Bash');
    expect(pre.querySelector('.md-lines')?.textContent).toBe('1');
    expect(pre.querySelector('button.md-copy')?.textContent).toBe('Copy');
    editor.view.dispatch(editor.state.tr.setNodeMarkup(0, undefined, {language: null}));
    expect(editor.view.dom.querySelector('pre')?.hasAttribute('data-lang')).toBe(false);
  } finally { editor.destroy(); }
});
