// Verify the hover slot delegates to a bookmark action and hands over to an existing glyph.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { blockTag, setBlockGlyphs } from './blockTag';

it('uses the block under the pointer and preserves the existing glyph as the clickable control', () => {
  const host = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: host, extensions: extensions(), content: '<p>First</p><p>Second</p>' });
  const toggle = vi.fn();
  const first = editor.state.doc.firstChild!;
  const block = { pos: first.nodeSize, node: editor.state.doc.lastChild! };
  const tag = blockTag(editor, toggle);
  const glyph = document.createElement('button');
  try {
    tag.place(block, 12, 72);
    tag.button.click();
    expect(toggle).toHaveBeenCalledExactlyOnceWith(block);
    setBlockGlyphs(editor, new Map([[block.pos, glyph]]));
    expect(tag.button.classList.contains('md-tag-occupied')).toBe(true);
    expect(tag.contains(glyph)).toBe(true);
    expect(glyph.style.getPropertyValue('--md-glyph-y')).toBe('72px');
    tag.hide();
    expect(glyph.classList.contains('md-glyph-docked')).toBe(false);
    expect(tag.contains(glyph)).toBe(false);
  } finally {
    tag.destroy();
    editor.destroy();
    host.remove();
  }
});
