// Document edit marks: exact Markdown round trips, editing inside them, and one-step formatting.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { CellSelection } from '@tiptap/pm/tables';
import { extensions } from '../src/webview/markdown/schema';
import { composeBody, parse, sourceMap, toMarkdown } from '../src/webview/markdown/markdown';
import { changeEditRun, editMarkActive, editRunAt, removeEditMarks, setEditMark, toggleEditMark } from '../src/webview/menus/editMarks';

const editors: Editor[] = [];
// jsdom has no text geometry; undo scrolls to the selection.
Range.prototype.getClientRects = () => Object.assign([new DOMRect()], { item: () => null });
Range.prototype.getBoundingClientRect = () => new DOMRect();
afterEach(() => { for (const editor of editors.splice(0)) editor.destroy(); });

function open(md: string) {
  const editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: extensions() });
  editors.push(editor);
  editor.chain().setMeta('addToHistory', false).setContent(parse(md), { emitUpdate: false }).run();
  const map = sourceMap(md, editor.state.doc);
  const find = (text: string) => {
    let at = -1;
    editor.state.doc.descendants((node, pos) => { if (at < 0 && node.isText && node.text!.includes(text)) at = pos + node.text!.indexOf(text); });
    expect(at, text).toBeGreaterThan(0);
    return at;
  };
  return {
    editor, find,
    save: () => composeBody(editor.state.doc, map).text,
    select: (from: string, to = from) => editor.commands.setTextSelection({ from: find(from), to: find(to) + to.length }),
    marks: () => [...editor.view.dom.querySelectorAll('.md-edit')].map(el => [el.localName, el.textContent]),
  };
}

describe('reading and saving', () => {
  it.each([
    ['paragraph', 'a <ins>b</ins> c', [['ins', 'b']]],
    ['replacement with a space inside the tag', '<del>old </del><ins>new</ins> text', [['del', 'old '], ['ins', 'new']]],
    ['bold inside', '<ins>**a** b</ins>', [['ins', 'a b']]],
    ['bold outside', '**x <del>a </del><ins>b</ins> y**', [['del', 'a '], ['ins', 'b']]],
    ['heading', '### <del>Option </del><ins>Module</ins> 3', [['del', 'Option '], ['ins', 'Module']]],
    ['list', '- <ins>a</ins>\n- b', [['ins', 'a']]],
    ['task list', 'P.\n\n- [ ] <ins>a</ins>\n- [x] b', [['ins', 'a']]],
    ['table', '| A | B |\n| - | - |\n| <del>x </del><ins>y</ins> | z |', [['del', 'x '], ['ins', 'y']]],
    ['link and code', '<ins>[l](a.md) and `c`</ins>', [['ins', 'l and c']]],
  ])('shows %s without the tags and keeps every byte', (_name, md, marks) => {
    const doc = open(md + '\n');
    expect(doc.marks()).toEqual(marks);
    expect(doc.editor.view.dom.querySelector('.raw-inline')).toBeNull();
    expect(doc.save()).toBe(md + '\n');
  });

  it.each(['a <ins>b', 'a</ins> b', '<ins>a <del>b</del> c</ins>', '<ins class="x">a</ins>', 'a <ins></ins> b', '`<ins>a</ins>`',
    '<INS>a</INS>', 'a <ins>b</del> c', '```\n<ins>a</ins>\n```', '<style>\nins { color: red; }\n</style>'])('keeps %j as source', md => {
    const doc = open(md + '\n');
    expect(doc.marks()).toEqual([]);
    expect(doc.save()).toBe(md + '\n');
    expect(toMarkdown(md + '\n')).toBe(md + '\n');
  });

  it('marks a pair that follows an unpaired tag', () => {
    expect(open('a <ins>b <ins>c</ins>\n').marks()).toEqual([['ins', 'c']]);
  });

  it('edits inside both tags and leaves other blocks alone', () => {
    const doc = open('Keep  *this*.\n\n<del>old </del><ins>new</ins> text.\n');
    doc.editor.commands.insertContentAt(doc.find('new') + 1, 'X');
    doc.editor.commands.insertContentAt(doc.find('old') + 1, 'Y');
    expect(doc.save()).toBe('Keep  *this*.\n\n<del>oYld </del><ins>nXew</ins> text.\n');
  });

  it('still reads a pasted <del> as strikethrough', () => {
    const { editor } = open('a\n');
    editor.commands.setContent('<p><del>x</del></p>');
    expect(composeBody(editor.state.doc).text).toBe('~~x~~\n');
  });
});

describe('Added and Deleted', () => {
  it('adds, replaces and removes a mark, each as one undo step', () => {
    const doc = open('one two three\n');
    doc.select('two');
    expect(editMarkActive(doc.editor, 'docAdded')).toBe(false);
    toggleEditMark(doc.editor, 'docAdded');
    expect(doc.save()).toBe('one <ins>two</ins> three\n');
    expect(editMarkActive(doc.editor, 'docAdded')).toBe(true);
    toggleEditMark(doc.editor, 'docDeleted');
    expect(doc.save()).toBe('one <del>two</del> three\n');
    toggleEditMark(doc.editor, 'docDeleted');
    expect(doc.save()).toBe('one two three\n');
    doc.editor.commands.undo();
    expect(doc.save()).toBe('one <del>two</del> three\n');
    doc.editor.commands.undo();
    expect(doc.save()).toBe('one <ins>two</ins> three\n');
    doc.editor.commands.undo();
    expect(doc.save()).toBe('one two three\n');
  });

  it('keeps typing after a click in its own undo step', () => {
    const doc = open('one two\n');
    doc.select('two');
    toggleEditMark(doc.editor, 'docAdded');
    doc.editor.view.dispatch(doc.editor.state.tr.insertText('X', doc.find('two') + 1));
    doc.editor.commands.undo();
    expect(doc.save()).toBe('one <ins>two</ins>\n');
  });

  it('changes only the selected part of marked text', () => {
    const doc = open('<ins>one two three</ins>\n');
    doc.select('two');
    toggleEditMark(doc.editor, 'docAdded');
    expect(doc.save()).toBe('<ins>one </ins>two<ins> three</ins>\n');
    doc.select('one', 'three');
    expect(editMarkActive(doc.editor, 'docAdded')).toBe(false);
    toggleEditMark(doc.editor, 'docAdded');
    expect(doc.save()).toBe('<ins>one two three</ins>\n');
  });

  it('marks every block of a selection separately', () => {
    const doc = open('# Head\n\nfirst para\n\n- item a\n- item b\n\n```\ncode\n```\n\nlast\n');
    doc.select('Head', 'last');
    toggleEditMark(doc.editor, 'docAdded');
    expect(doc.save()).toBe('# <ins>Head</ins>\n\n<ins>first para</ins>\n\n- <ins>item a</ins>\n- <ins>item b</ins>\n\n```\ncode\n```\n\n<ins>last</ins>\n');
  });

  it('stops at line breaks', () => {
    const doc = open('one<br>two  \nthree\n');
    doc.select('one', 'three');
    toggleEditMark(doc.editor, 'docDeleted');
    expect(doc.save()).toBe('<del>one</del><br><del>two</del>  \n<del>three</del>\n');
  });

  it('marks selected table cells and keeps the table valid', () => {
    const doc = open('| A | B |\n| --- | --- |\n| one | two |\n');
    const cell = (text: string) => doc.editor.state.doc.resolve(doc.find(text)).before(-1);
    doc.editor.view.dispatch(doc.editor.state.tr.setSelection(CellSelection.create(doc.editor.state.doc, cell('one'), cell('two'))));
    toggleEditMark(doc.editor, 'docAdded');
    expect(doc.save()).toContain('| <ins>one</ins> | <ins>two</ins> |');
    expect(open(doc.save()).marks()).toEqual([['ins', 'one'], ['ins', 'two']]);
  });

  it('ignores text inside literal tags and read-only documents', () => {
    const doc = open('<ins class="x">a</ins> b\n');
    doc.select('a');
    expect(toggleEditMark(doc.editor, 'docAdded')).toBe(false);
    doc.editor.setEditable(false);
    doc.select('b');
    const dispatch = vi.spyOn(doc.editor.view, 'dispatch');
    expect(toggleEditMark(doc.editor, 'docAdded')).toBe(false);
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe('removing and changing marks', () => {
  it('removes every mark a selection touches, also with unmarked text in it', () => {
    const doc = open('a <ins>b</ins> c <del>d </del><ins>e</ins> f\n');
    doc.select('a', 'f');
    expect(removeEditMarks(doc.editor)).toBe(true);
    expect(doc.save()).toBe('a b c d e f\n');
    doc.editor.commands.undo();
    expect(doc.save()).toBe('a <ins>b</ins> c <del>d </del><ins>e</ins> f\n');
    doc.select('c');
    expect(removeEditMarks(doc.editor)).toBe(false);
  });

  it('keeps a mark when it is chosen again', () => {
    const doc = open('<ins>one</ins>\n');
    doc.select('one');
    setEditMark(doc.editor, 'docAdded');
    expect(doc.save()).toBe('<ins>one</ins>\n');
  });

  it('works on the whole run across bold and code, as one undo step', () => {
    const md = 'x <ins>one **two** `three`</ins> y\n';
    const doc = open(md);
    const run = editRunAt(doc.editor.state, doc.find('two') + 1)!;
    expect(doc.editor.state.doc.textBetween(run.from, run.to)).toBe('one two three');
    changeEditRun(doc.editor, run, 'docDeleted');
    expect(doc.save()).toBe('x <del>one **two** `three`</del> y\n');
    changeEditRun(doc.editor, editRunAt(doc.editor.state, doc.find('two'))!);
    expect(doc.save()).toBe('x one **two** `three` y\n');
    doc.editor.commands.undo();
    doc.editor.commands.undo();
    expect(doc.save()).toBe(md);
    expect(editRunAt(doc.editor.state, doc.find('x'))).toBeUndefined();
  });

  it('types plain text next to a mark and marked text inside it', () => {
    const doc = open('a <ins>bc</ins> d\n');
    const type = (at: number, text: string) => { doc.editor.commands.setTextSelection(at); doc.editor.view.dispatch(doc.editor.state.tr.insertText(text)); };
    type(doc.find('bc') + 2, 'X');
    type(doc.find('bc') + 1, 'Y');
    type(doc.find('bYc'), 'Z');
    expect(doc.save()).toBe('a Z<ins>bYc</ins>X d\n');
  });
});
