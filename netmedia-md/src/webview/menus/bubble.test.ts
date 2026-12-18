// The selection toolbar exposes formatting, block conversion, and the copy/export menu.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { bubbleExtensions } from './bubble';

vi.hoisted(() => vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: vi.fn() })));

it.each([
  ['MacIntel', ['⌘B', '⌘I', '⇧⌘S', '⌘E', '⌘K']],
  ['Win32', ['Ctrl+B', 'Ctrl+I', 'Ctrl+Shift+S', 'Ctrl+E', 'Ctrl+K']],
] as const)('shows formatting shortcuts for %s in Word View', (platform, keys) => {
  const platformStub = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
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
      'Turn into', ...['Bold', 'Italic', 'Strikethrough', 'Code', 'Link'].map((title, i) => `${title} (${keys[i]})`), 'Mark edit: added or deleted', 'Send to Claude Code', 'More: copy and export',
    ]);
  } finally {
    editor.destroy();
    host.remove();
    platformStub.mockRestore();
  }
});
