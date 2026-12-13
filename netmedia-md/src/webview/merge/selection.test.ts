// A disk edit before or around the current paragraph preserves the caret within that paragraph.
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { expect, it } from 'vitest';
import { preserveMergeSelection } from './selection';

it('keeps the same character selected when disk changes surround the selected block', () => {
  const editor = new Editor({ extensions: [StarterKit], content: '<p>top</p><p>reading here</p><p>end</p>' });
  try {
    editor.commands.setTextSelection({ from: 6, to: 13 });
    const selection = () => editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to);
    expect(selection()).toBe('reading');
    preserveMergeSelection(editor, () => {
      editor.commands.setContent('<p>longer new introduction</p><p>reading here</p><p>new conclusion</p>');
    });
    expect(selection()).toBe('reading');
  } finally { editor.destroy(); }
});
