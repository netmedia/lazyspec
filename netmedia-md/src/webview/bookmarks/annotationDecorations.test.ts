// Drive the mounted editor overlays and the real minimal-diff serializer with text and element annotations.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { composeBody, parse, sourceMap, splitFrontmatter, withEol } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { annotationAt, indexBlocks } from './anchors';
import { bookmarkView } from './view';

it('keeps source bytes and undo history intact while annotating, highlighting, editing and removing overlays', () => {
  const source = '---\r\ntitle: "Pricing"\r\n---\r\n##   Pricing\r\n\r\nA **price** today.\r\n\r\n![sku](png/sku.png)\r\n';
  const { frontmatter, body } = splitFrontmatter(source);
  const lf = body.replace(/\r\n/g, '\n');
  const page = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: page, extensions: extensions(), content: parse(lf) });
  const doc = editor.state.doc;
  const bytes = sourceMap(lf, doc);
  const cursor = editor.state.selection;
  const changed: boolean[] = [];
  editor.on('transaction', ({ transaction }) => { changed.push(transaction.docChanged); });
  const view = bookmarkView(editor, { edit: vi.fn(), reattach: vi.fn(), remove: vi.fn(), next: vi.fn(), reply: vi.fn(), save: vi.fn() });
  try {
    const work = indexBlocks(doc);
    let next = work.next();
    while (!next.done) next = work.next();
    const index = next.value;
    const pos = index.blocks[1].pos + 3;
    const range = { ...annotationAt(index, 'r', pos, pos + 5)!, type: 'todo' as const, name: 'Pricing' };
    const image = { ...annotationAt(index, 'i', index.blocks[2].pos + 1, undefined, true)!, type: 'comment' as const, status: 'resolved' as const };
    const marks = [range, image];
    view.setAnnotations(marks, index, 1);
    expect(page.querySelector('.md-bookmark-gutter.ProseMirror-widget')).toBeTruthy();
    expect(page.querySelector('.md-annotation-range')?.textContent).toBe('price');
    expect(page.querySelector('img.md-annotation-element')).toBeTruthy();
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 150, 18));
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ top: 50, bottom: 68, left: 100, right: 100 });
    expect(view.layout(marks, index)).toMatchObject([{ annotationType: 'todo', label: 'Pricing' }]);
    expect(view.layout(marks, index, true)).toHaveLength(2);
    expect(page.querySelector('.md-bookmark-glyph[data-resolved]')).toBeTruthy();
    const glyph = page.querySelector<HTMLButtonElement>('.md-bookmark-glyph')!;
    glyph.dispatchEvent(new Event('pointerenter'));
    expect(page.querySelector('.md-annotation-active')?.textContent).toBe('price');
    view.edit(range, index, 1, 'edit');
    expect(page.querySelector('.md-annotation-popover')).toBeTruthy();
    expect(frontmatter + withEol(composeBody(editor.state.doc, bytes).text, '\r\n')).toBe(source);
    expect(editor.state.doc).toBe(doc);
    view.setAnnotations([], index, 2);
    expect(page.querySelector('.md-bookmark-gutter')).toBeNull();
    expect(editor.state.selection.eq(cursor)).toBe(true);
    expect(editor.can().undo()).toBe(false);
    expect(changed).not.toContain(true);
  } finally { view.dispose(); editor.destroy(); page.remove(); vi.restoreAllMocks(); }
});

it('leaves a final code block intact when the first transaction is displaying an annotation', () => {
  const page = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: page, extensions: extensions(), content: parse('```ts\nconst x = 1;\n```') });
  const doc = editor.state.doc;
  const view = bookmarkView(editor, { edit: vi.fn(), reattach: vi.fn(), remove: vi.fn(), next: vi.fn(), reply: vi.fn(), save: vi.fn() });
  try {
    expect(doc.lastChild?.type.name).toBe('codeBlock');
    const work = indexBlocks(doc);
    let next = work.next();
    while (!next.done) next = work.next();
    const at = next.value;
    view.setAnnotations([annotationAt(at, 'code', 1)!], at, 1);
    expect(editor.state.doc).toBe(doc);
  } finally { view.dispose(); editor.destroy(); page.remove(); }
});
