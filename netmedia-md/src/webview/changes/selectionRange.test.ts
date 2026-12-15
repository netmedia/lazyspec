// Selection line ranges and unique commit summaries use real Markdown source lines.
import { afterEach, describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { AllSelection, TextSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import type { LineAuthor } from '../../protocol';
import { extensions } from '../markdown/schema';
import { composeBody, parse, sourceMap, splitFrontmatter } from '../markdown/markdown';
import { selectionAuthors } from './blameBlocks';
import { caretTarget, copySourceMapping, selectionSpans, selectionTarget, sourceBlocks, textSpan } from './selectionRange';

const editors: Editor[] = [];
afterEach(() => { editors.splice(0).forEach(editor => editor.destroy()); });

function fixture(source: string) {
  const body = splitFrontmatter(source).body.replace(/\r\n/g, '\n');
  const editor = new Editor({ element: document.createElement('div'), extensions: extensions(), content: parse(body) });
  editors.push(editor);
  const doc = editor.state.doc;
  const composed = composeBody(doc, sourceMap(body, doc));
  const projection = { source, body: composed.text, starts: composed.starts };
  const blocks = sourceBlocks(editor, source, projection);
  function pos(text: string) {
    let found: number | undefined;
    doc.descendants((node, at) => {
      if (node.isText && node.text!.includes(text)) found ??= at + node.text!.indexOf(text);
    });
    if (found === undefined) throw new Error('Missing text: ' + text);
    return found;
  }
  const select = (from: number, to: number) => selectionTarget(doc, TextSelection.create(doc, from, to), blocks, source, projection);
  return { doc, blocks, projection, pos, select };
}

describe('selection blame source lines', () => {
  it('maps a partial selection to exact Markdown offsets with frontmatter and CRLF', () => {
    const source = '---\r\nx: y\r\n---\r\n\r\nOne **two**\r\nthree four\r\n';
    const { doc, projection, pos } = fixture(source);
    const selection = TextSelection.create(doc, pos('One') + 1, pos('three') + 2);
    const [range] = selectionSpans(selection);
    const text = textSpan(doc, range.from, range.to)!;
    const mapping = copySourceMapping(doc, source, projection);
    const offsets = mapping.text(text.from, text.to)!;
    expect(source.slice(offsets.from, offsets.to)).toBe('ne **two**\r\nth');
    expect(mapping.line(offsets.from)).toBe(5);
    expect(mapping.line(offsets.to - 1)).toBe(6);
  });

  it('keeps individual cell spans and omits the unselected column', () => {
    const source = '| Alpha | Bravo |\n| --- | --- |\n| Charlie | Delta |\n';
    const { doc, projection } = fixture(source);
    const cells: number[] = [];
    doc.descendants((node, at) => {
      if (node.type.name === 'tableHeader' || node.type.name === 'tableCell') cells.push(at);
    });
    const selection = CellSelection.create(doc, cells[0], cells[2]);
    const mapping = copySourceMapping(doc, source, projection);
    const markdown = selectionSpans(selection).map(({ from, to }) => {
      const span = textSpan(doc, from, to)!;
      const offsets = mapping.text(span.from, span.to)!;
      return source.slice(offsets.from, offsets.to);
    });
    expect(markdown.sort()).toEqual(['Alpha', 'Charlie']);
  });

  it('selects individual soft lines and honors CRLF, frontmatter and reverse selection', () => {
    const { pos, select } = fixture('---\r\nx: y\r\n---\r\n\r\n# Title\r\n\r\nFirst line\r\n**Second** line\r\nThird line\r\n');
    expect(select(pos('Second'), pos('Second') + 6)?.lines).toEqual({ from: 8, to: 8 });
    expect(select(pos('Third') + 5, pos('Second'))?.lines).toEqual({ from: 8, to: 9 });
    expect(select(pos('First'), pos('Third'))?.lines).toEqual({ from: 7, to: 8 });
  });

  it('maps multi-paragraph, whole-document and structured selections with frontmatter', () => {
    const source = ['---', 'title: Sample', '---', '', 'Alpha paragraph', '', 'Bravo paragraph', '',
      'Charlie paragraph', '', '- List first', '- List second', '', '| Col A | Col B |',
      '| --- | --- |', '| Row A | Row B |', '', '```ts', 'const a = 1', 'const b = 2', '```', ''].join('\n');
    const { doc, blocks, projection, pos, select } = fixture(source);
    expect(select(pos('Alpha') + 2, pos('Alpha') + 4)?.lines).toEqual({ from: 5, to: 5 });
    expect(select(pos('Alpha') + 2, pos('Charlie') + 4)?.lines).toEqual({ from: 5, to: 9 });
    expect(select(pos('Alpha') + 2, pos('Charlie'))?.lines).toEqual({ from: 5, to: 7 });
    expect(select(pos('List first') + 2, pos('List second') + 4)?.lines).toEqual({ from: 11, to: 12 });
    expect(select(pos('Col B') + 2, pos('Row A') + 4)?.lines).toEqual({ from: 14, to: 16 });
    // A drag across cells in the editor can be a CellSelection rather than a TextSelection.
    const cells: number[] = [];
    doc.descendants((node, at) => {
      if (node.type.name === 'tableHeader' || node.type.name === 'tableCell') cells.push(at);
    });
    expect(selectionTarget(doc, CellSelection.create(doc, cells[0], cells[2]), blocks, source, projection)?.lines)
      .toEqual({ from: 14, to: 16 });
    expect(select(pos('const a') + 2, pos('const b') + 4)?.lines).toEqual({ from: 19, to: 20 });
    expect(selectionTarget(doc, new AllSelection(doc), blocks, source, projection)?.lines).toEqual({ from: 5, to: 20 });
  });

  it('handles multiline code and uses the entire fenced block for a caret', () => {
    const { pos, select, doc, blocks, projection } = fixture('```ts\nconst a = 1\nconst b = 2\n```\n');
    const at = pos('const b');
    expect(select(at, at + 7)?.lines).toEqual({ from: 3, to: 3 });
    expect(caretTarget(doc, TextSelection.create(doc, at), blocks, projection)?.lines).toEqual({ from: 1, to: 4 });
  });

  it('uses source rows across list items, tables and quoted soft lines', () => {
    const { pos, select } = fixture('- First\n- Second\n\n| A | B |\n| --- | --- |\n| C | D |\n\n> One\n> Two\n');
    expect(select(pos('Second'), pos('C') + 1)?.lines).toEqual({ from: 2, to: 6 });
    expect(select(pos('A'), pos('B') + 1)?.lines).toEqual({ from: 4, to: 4 });
    expect(select(pos('Two'), pos('Two') + 3)?.lines).toEqual({ from: 9, to: 9 });
  });

  it('deduplicates commits, sorts newest first and prioritizes uncommitted lines', () => {
    const { pos, select } = fixture('First\nSecond\nThird\nFourth\n');
    const target = select(pos('Second'), pos('Fourth') + 6)!;
    const author = (line: number, commit: string | null, date: string): LineAuthor => ({ line, commit, date, author: commit ?? 'You', summary: 'Subject' });
    const one = author(2, 'old', '2025-01-01'), latest = author(3, 'new', '2025-02-01'), other = author(4, 'new', '2025-02-01');
    const lines = [author(1, 'outside', '2026-01-01'), one, latest, other];
    expect(selectionAuthors(target, lines)).toEqual({ latest, commits: [other, one] });
    const uncommitted = author(4, null, '');
    expect(selectionAuthors(target, [...lines.slice(0, 3), uncommitted])).toEqual({ latest: uncommitted, commits: [latest, one] });
  });
});
