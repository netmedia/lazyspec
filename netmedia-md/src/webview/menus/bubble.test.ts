// The selection toolbar exposes formatting, block conversion, and the copy/export menu.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { bubbleExtensions } from './bubble';

vi.hoisted(() => vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: vi.fn() })));

it('keeps the selection toolbar focused on formatting in Word View', () => {
  const host = document.body.appendChild(document.createElement('div'));
  host.id = 'editor';
  host.dataset.mode = 'edit';
  const editor = new Editor({
    element: host,
    extensions: [...extensions(), ...bubbleExtensions()],
    content: '<p>Select this passage.</p>',
  });
  try {
    editor.commands.setTextSelection({ from: 1, to: 7 });
    editor.view.focus();
    editor.view.dispatch(editor.state.tr.setMeta('mdBubble', 'show'));
    const buttons = Array.from(host.ownerDocument.querySelectorAll<HTMLButtonElement>('.md-bubble > button'));
    expect(buttons.map(button => button.title)).toEqual([
      'Turn into', 'Bold (⌘B)', 'Italic (⌘I)', 'Strikethrough (⇧⌘S)', 'Code (⌘E)', 'Link (⌘K)', 'More: copy and export',
    ]);
  } finally {
    editor.destroy();
    host.remove();
  }
});
