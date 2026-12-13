// The view-only highlight follows retained paragraphs and the caret without disturbing editing or serialization.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { ParagraphFocus, setViewportParagraph, viewportParagraph } from './paragraphFocus';

it('keeps focus through an insertion, drops a removed target and follows a collapsed text selection', () => {
  const update = vi.fn();
  const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), ParagraphFocus],
    content: '<p>A</p><p>B</p>', onUpdate: update });
  try {
    const b = editor.view.dom.querySelectorAll('p')[1];
    setViewportParagraph(editor, b);
    expect(editor.getHTML()).toBe('<p>A</p><p>B</p>');
    expect(update).not.toHaveBeenCalled();
    editor.commands.insertContentAt(1, 'before ');
    expect(viewportParagraph(editor)).toBe(b);
    expect(b.classList.contains('md-focus-paragraph')).toBe(true);
    editor.commands.deleteRange({ from: editor.state.doc.firstChild!.nodeSize, to: editor.state.doc.content.size });
    expect(viewportParagraph(editor)).toBeNull();
    setViewportParagraph(editor, undefined);
    editor.commands.setTextSelection(1);
    expect(editor.view.dom.querySelector('.md-focus-paragraph')?.textContent).toBe('before A');
    editor.commands.setTextSelection({ from: 1, to: 2 });
    expect(editor.view.dom.querySelector('.md-focus-paragraph')).toBeNull();
  } finally {
    editor.destroy();
  }
});
