// Croatian proofreading in the editor: textMap (plain text ↔ document positions) and an explicit run's edits as review
// findings applied in one transaction (rangeFindings + applyFindings), on a real jsdom editor. Accepting must rewrite only
// the changed block on save and undo in a single step.
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { extensions } from '../src/webview/markdown/schema';
import { composeBody, parse, sourceMap, splitFrontmatter } from '../src/webview/markdown/markdown';
import type { EditorState } from '@tiptap/pm/state';
import { textMap } from '../src/webview/croat/textMap';
import type { TextMap } from '../src/webview/croat/textMap';
import { applyFindings, findingOf, rangeFindings } from '../src/webview/croat/findings';
import type { CroatEdit } from '../src/protocol';
import { validateResult } from '../src/host/croat';

const editors: Editor[] = [];
afterEach(() => { for (const e of editors.splice(0)) e.destroy(); });

function open(md: string) {
  const ed = new Editor({ element: document.createElement('div'), extensions: extensions(), content: '' });
  editors.push(ed);
  const { body } = splitFrontmatter(md);
  ed.chain().setMeta('addToHistory', false).setContent(parse(body), { emitUpdate: false }).run();
  const map = sourceMap(body, ed.state.doc);
  return { ed, save: () => composeBody(ed.state.doc, map).text };
}

/** Document range of the first textblock whose text contains `needle`. */
function block(ed: Editor, needle: string) {
  let r: { from: number; to: number } | undefined;
  ed.state.doc.descendants((n, p) => {
    if (!r && n.isTextblock && n.textContent.includes(needle)) r = { from: p + 1, to: p + 1 + n.content.size };
    return !r;
  });
  if (!r) throw new Error('no block ' + needle);
  return r;
}

/** What the fake croat would answer for `text`: every occurrence of `from` → `to`. */
const fix = (text: string, ...pairs: [string, string][]) =>
  validateResult({ edits: pairs.flatMap(([a, b]) => { const out = []; for (let i = text.indexOf(a); i >= 0; i = text.indexOf(a, i + a.length)) out.push({ start: i, end: i + a.length, original: a, replacement: b, kind: 'test' }); return out; }) }, text).edits;

/** An explicit run's edits as review findings, all applied in one transaction (Accept all). */
const applyEdits = (state: EditorState, map: TextMap, edits: CroatEdit[]) =>
  applyFindings(state, rangeFindings(state.doc, map, { edits, variants: [] }, new Set(), 1));

const SRC = 'Prvi odlomak je uredan.\n\nNemogu doći **tačno** u pet, ali `Nemogu` u kodu ostaje.\n\n```\nNemogu\n```\n\nTreći odlomak je uredan.\n';

describe('croat apply', () => {
  it('maps edits across marks, rewrites only the changed block, and undoes in one step', () => {
    const { ed, save } = open(SRC);
    const { from, to } = block(ed, 'Nemogu doći');
    const map = textMap(ed.state.doc, from, to);
    expect(map.text).toBe('Nemogu doći tačno u pet, ali kod u kodu ostaje.');
    const edits = fix(map.text, ['Nemogu', 'Ne mogu'], ['tačno', 'točno']);
    const tr = applyEdits(ed.state, map, edits)!;
    ed.view.dispatch(tr);
    const out = save();
    expect(out).toBe(SRC.replace('Nemogu doći **tačno**', 'Ne mogu doći **točno**'));
    expect(out).toContain('`Nemogu`'); // inline code and the code block are untouched
    expect(out).toContain('```\nNemogu\n```');
    ed.commands.undo();
    expect(save()).toBe(SRC); // one transaction = one undo step
  });

  it('drops an edit that touches code or a block boundary, keeps the rest', () => {
    const { ed } = open(SRC);
    const { from, to } = block(ed, 'Nemogu doći');
    const map = textMap(ed.state.doc, from, to);
    const code = map.text.indexOf('kod');
    expect(map.resolve({ start: code, end: code + 3, original: 'kod', replacement: 'x', kind: 't' })).toBeNull();
    expect(map.resolve({ start: 0, end: 6, original: 'Nemogu', replacement: 'x', kind: 't' })).not.toBeNull();
    expect(map.resolve({ start: 0, end: 6, original: 'Nemoxx', replacement: 'x', kind: 't' })).toBeNull(); // text no longer matches
    expect(map.resolve({ start: 0, end: 999, original: 'a', replacement: 'x', kind: 't' })).toBeNull();
  });

  it('a multi-block selection separates blocks with a newline and refuses edits across it', () => {
    const { ed } = open(SRC);
    const map = textMap(ed.state.doc, block(ed, 'Prvi').from, block(ed, 'Treći').to);
    expect(map.text.split('\n')).toEqual(['Prvi odlomak je uredan.', 'Nemogu doći tačno u pet, ali kod u kodu ostaje.', 'kod', 'Treći odlomak je uredan.']);
    const i = map.text.indexOf('uredan.\n');
    expect(map.resolve({ start: i, end: i + 8, original: 'uredan.\n', replacement: 'x', kind: 't' })).toBeNull();
  });

  it('inserts at a point (a missing comma) and applies edits last-first without shifting', () => {
    const { ed, save } = open('Doći ću sutra ali ne danas.\n');
    const { from, to } = block(ed, 'Doći');
    const map = textMap(ed.state.doc, from, to);
    const at = map.text.indexOf(' ali');
    const edits = [
      { start: 0, end: 4, original: 'Doći', replacement: 'Doći,', kind: 'a' },
      { start: at, end: at, original: '', replacement: ',', kind: 'comma' },
    ];
    ed.view.dispatch(applyEdits(ed.state, map, edits)!);
    expect(save()).toBe('Doći, ću sutra, ali ne danas.\n');
  });

  it('review findings carry a run-prefixed id, the review flag and the exact document text', () => {
    const { ed } = open(SRC);
    const { from, to } = block(ed, 'Nemogu doći');
    const map = textMap(ed.state.doc, from, to);
    const decos = rangeFindings(ed.state.doc, map, { edits: fix(map.text, ['Nemogu', 'Ne mogu'], ['tačno', 'točno']), variants: [] }, new Set(), 7);
    expect(decos.map((d) => [ed.state.doc.textBetween(d.from, d.to), findingOf(d)!.review, findingOf(d)!.id.startsWith('r7:')])).toEqual([['Nemogu', true, true], ['tačno', true, true]]);
    expect(decos.map((d) => (d as unknown as { type: { attrs: { class: string } } }).type.attrs.class)).toEqual(['md-croat-mark md-croat-sug md-croat-fix', 'md-croat-mark md-croat-sug md-croat-fix']);
  });

  it('applies nothing when every edit was reverted', () => {
    const { ed } = open(SRC);
    const { from, to } = block(ed, 'Nemogu doći');
    expect(applyEdits(ed.state, textMap(ed.state.doc, from, to), [])).toBeNull();
  });
});
