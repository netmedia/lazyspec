// Recovery checkpoints must match minimal-diff serialization after every edit and undo.
import { Editor } from '@tiptap/core';
import { afterEach, expect, it, vi } from 'vitest';
import { DraftBody } from './draftBody';
import * as markdown from './markdown';
import { extensions } from './schema';

let ed: Editor | undefined;
afterEach(() => { ed?.destroy(); vi.restoreAllMocks(); });

function open(input: string) {
  const { frontmatter, body } = markdown.splitFrontmatter(input);
  const lf = body.replace(/\r\n/g, '\n'), eol = markdown.detectEol(input);
  const editor = ed = new Editor({ element: document.createElement('div'), content: markdown.parse(lf), extensions: extensions() });
  const source = markdown.sourceMap(lf, editor.state.doc);
  const draft = new DraftBody(source, eol);
  editor.on('update', ({ transaction }) => draft.update(transaction, editor.state.doc));
  const full = markdown.composeBody;
  const verify = () => {
    const expected = frontmatter + markdown.withEol(full(editor.state.doc, source, false).text, eol);
    expect(frontmatter + draft.read(editor.state.doc)).toBe(expected);
    return expected;
  };
  const append = (index: number, addition: string) => {
    const doc = editor.state.doc;
    let end = -1;
    doc.forEach((node, at, i) => { if (index === i) end = at + node.nodeSize - 1; });
    editor.view.dispatch(editor.state.tr.insertText(addition, end));
    return verify();
  };
  return { editor, draft, source, verify, append };
}

it.each(['\n', '\r\n'] as const)('reuses unchanged source across typing, block switches and undo with %j endings', eol => {
  const text = ['---', 'title: Preserve this header', '---', '# Head', '', 'A __word__.', '', 'Next.', '', '> Quote', '', ''].join(eol);
  const { editor, verify, append } = open(text);
  const compose = vi.spyOn(markdown, 'composeBody');
  expect(append(1, 'a')).toBe(text.replace('__word__.', '__word__.a'));
  expect(append(1, 'b')).toBe(text.replace('__word__.', '__word__.ab'));
  expect(compose).toHaveBeenCalledTimes(1);
  append(2, 'c');
  append(2, 'd');
  expect(compose).toHaveBeenCalledTimes(2);
  expect(editor.commands.undo()).toBe(true);
  verify();
  expect(editor.commands.redo()).toBe(true);
  verify();
});

it('uses full context for compact separators, structural changes, emptied paragraphs and restored source spelling', () => {
  const { editor, append, verify } = open('# Heading\nParagraph.\n## Next\nSame\n\nSame\n');
  expect(append(1, 'x')).toContain('# Heading\nParagraph.x\n## Next');
  append(1, 'y');
  append(4, 'x');
  const end = editor.state.doc.content.size - 1;
  editor.view.dispatch(editor.state.tr.delete(end - 1, end)); // Regain the original match, including its neighbours.
  verify();
  editor.view.dispatch(editor.state.tr.delete(end - 5, end - 1));
  verify();
  editor.view.dispatch(editor.state.tr.insertText('New', editor.state.doc.content.size - 1));
  verify();
  editor.view.dispatch(editor.state.tr.split(editor.state.doc.content.size - 2));
  verify();
});

it('refreshes retained source when a second parse changes the active reference definitions', () => {
  const { append, verify } = open('[A][ref]\n\nParagraph.\n\n[ref]: https://example.com/');
  append(1, 'x');
  const previous = append(1, 'y');
  markdown.parse('Another document without reference definitions.');
  expect(verify()).not.toBe(previous);
});
