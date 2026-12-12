// Minimal-diff saves (composeBody + sourceMap): a save re-serializes only the top-level blocks the user changed.
// Drives a real (jsdom) editor so node identity, the trailing paragraph and undo behave as in the webview.
import { afterEach, describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Editor } from '@tiptap/core';
import { extensions } from '../src/webview/markdown/schema';
import { composeBody, parse, sourceMap, splitFrontmatter, toMarkdown } from '../src/webview/markdown/markdown';
import type { SourceMap } from '../src/webview/markdown/markdown';

const dir = join(__dirname, 'fixtures');
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.md'))
  .sort()
  .map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8').replace(/\r\n/g, '\n') }));
const fx = (n: string) => fixtures.find((f) => f.name.startsWith(n))!.text;

/** Open `md` the way sync.ts does; `save()` is what the next flush would write (LF). */
// Every editor is destroyed after its test: a live view keeps ProseMirror's DOM-observer timer running past jsdom teardown.
const editors: Editor[] = [];
afterEach(() => { for (const e of editors.splice(0)) e.destroy(); });

function open(md: string) {
  const ed = new Editor({ element: document.createElement('div'), extensions: extensions(), content: '' });
  editors.push(ed);
  const { frontmatter, body } = splitFrontmatter(md);
  ed.chain().setMeta('addToHistory', false).setContent(parse(body), { emitUpdate: false }).run();
  const map: SourceMap = sourceMap(body, ed.state.doc);
  return {
    ed,
    save: () => frontmatter + composeBody(ed.state.doc, map).text,
    full: () => frontmatter + composeBody(ed.state.doc).text,
    map,
  };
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

const typeAt = (ed: Editor, pos: number, s: string) => ed.view.dispatch(ed.state.tr.insertText(s, pos));

describe('minimal-diff save', () => {
  it('keeps compact heading boundaries, literal bracket spelling and the file ending on inline edits', () => {
    const body = 'See [details](guide.md) and [[EXAMPLE: unconfirmed]].';
    const source = '### Estimate\n' + body + '\n## Proof\nLast paragraph';
    const d = open(source);
    typeAt(d.ed, endOf(d.ed, 'See details and [[EXAMPLE: unconfirmed]].'), ' More.');
    typeAt(d.ed, endOf(d.ed, 'Last paragraph'), '.');
    expect(d.save()).toBe(source.replace(body, body + ' More.') + '.');
  });

  it.each(fixtures)('$name: an unedited document saves byte-identical (every block mapped)', ({ text }) => {
    const d = open(text);
    expect(d.save()).toBe(text);
    const nonEmpty = d.map.doc.childCount; // mapping must cover the document (so edits stay minimal everywhere)
    expect(d.map.built?.complete ?? nonEmpty === 0, 'source map stopped early').toBe(true);
  });

  it('U1: editing one cell of the first table leaves every other byte of the file alone', () => {
    const src = fx('12-');
    const d = open(src);
    typeAt(d.ed, endOf(d.ed, 'a'), 'x');
    const out = d.save();
    const cut = (s: string) => s.slice(s.indexOf('\nPlain table:'));
    expect(cut(out)).toBe(cut(src)); // tables 2 and 3, the separators and the trailing bytes
    expect(out).toContain('| ax ');
    expect(out.split('\n').length).toBe(src.split('\n').length);
  });

  it('U2: a document ending with a table keeps its trailing bytes (the editor adds an empty paragraph after it)', () => {
    for (const src of [fx('12-'), fx('40-'), fx('40-').replace(/\n$/, '')]) {
      const d = open(src);
      expect(d.ed.state.doc.lastChild!.type.name, 'trailing paragraph present').toBe('paragraph');
      typeAt(d.ed, 1 + 1, 'z'); // inside the first block
      const tail = src.slice(src.lastIndexOf('|'));
      expect(d.save().endsWith(tail), JSON.stringify(d.save().slice(-40))).toBe(true);
      expect(d.full().endsWith('|\n')).toBe(true); // the full path drops the empty trailing paragraph too
    }
  });

  it('U3: an edited aligned table has delimiter cells exactly as wide as its columns', () => {
    const d = open(fx('12-'));
    typeAt(d.ed, endOf(d.ed, 'a'), 'x');
    const lines = d.save().split('\n');
    const head = lines[0].split('|').slice(1, -1);
    const delim = lines[1].split('|').slice(1, -1);
    expect(delim.map((c) => c.length)).toEqual(head.map((c) => c.length));
    expect(delim.map((c) => c.trim())).toEqual([':' + '-'.repeat(head[0].length - 3), ':' + '-'.repeat(head[1].length - 4) + ':', '-'.repeat(head[2].length - 3) + ':']);
  });

  it('undo after an edit saves the original bytes again', () => {
    const src = fx('12-');
    const d = open(src);
    typeAt(d.ed, endOf(d.ed, 'Alpha'), 'x');
    expect(d.save()).not.toBe(src);
    d.ed.commands.undo();
    expect(d.save()).toBe(src);
  });

  it('a reused block never changes meaning next to a new neighbour (indented code after a list)', () => {
    const src = '- a\n\npara\n\n    code\n';
    const d = open(src);
    const p = endOf(d.ed, 'para');
    d.ed.view.dispatch(d.ed.state.tr.delete(p - 'para'.length - 1, p + 1));
    expect(toMarkdown(d.save())).toBe(toMarkdown(d.full()));
  });

  it('a reused block never swallows a new neighbour (unclosed fence, then text typed after it)', () => {
    const d = open('para\n\n```\ncode');
    expect(d.ed.state.doc.lastChild!.type.name).toBe('paragraph'); // the editor's trailing paragraph
    typeAt(d.ed, d.ed.state.doc.content.size - 1, 'after');
    const out = d.save();
    expect(out.startsWith('para\n\n```\ncode\n```')).toBe(true);
    expect(toMarkdown(out)).toBe(toMarkdown(d.full()));
  });

  it.each(fixtures)('$name: editing or deleting a block saves text that reopens as the same document', ({ text }) => {
    const d = open(text);
    const base = d.ed.state;
    const n = base.doc.childCount;
    const step = Math.max(1, Math.ceil(n / 16)); // every block of small fixtures, an even sample of big ones
    for (let i = 0; i < n; i += step) {
      let pos = 0;
      for (let c = 0; c < i; c++) pos += base.doc.child(c).nodeSize;
      const child = base.doc.child(i);
      let at = child.isTextblock ? pos + 1 : -1;
      child.descendants((x, p) => { if (at < 0 && x.isTextblock) at = pos + 1 + p + 1; return at < 0; });
      const trs = [base.tr.delete(pos, pos + child.nodeSize), ...(at < 0 ? [] : [base.tr.insertText('zz', at)])];
      for (const tr of trs) {
        const doc = base.apply(tr).doc; // runs appended transactions (trailing paragraph) like a dispatch
                const { frontmatter, body } = splitFrontmatter(text);
        const full = frontmatter + /^(?:[ \t]*\n)*/.exec(body)![0] + composeBody(doc).text; // what toMarkdown writes
        expect(toMarkdown(frontmatter + composeBody(doc, d.map).text), `block ${i}`).toBe(toMarkdown(full));
      }
    }
  }, 30_000);
});
