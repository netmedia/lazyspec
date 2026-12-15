// Exercise the Croatian Shift+7 shortcut through the editor's ProseMirror keymaps.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { BlockKeys } from '../blocks/keys';
import { extensions } from '../markdown/schema';
import { slashExtension } from './slash';

vi.hoisted(() => vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: vi.fn() })));

it.each(['Win32', 'MacIntel'])('prefers the slash from Croatian Shift+7 to the Digit7 fallback on %s', platform => {
  const stub = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  const mod = platform === 'MacIntel' ? { metaKey: true } : { ctrlKey: true };
  const editor = new Editor({
    element: document.body.appendChild(document.createElement('div')),
    extensions: [...extensions(), BlockKeys, slashExtension({
      listPages: async () => [], listImages: async () => [], listLinkTargets: async () => [], saveImage: vi.fn(),
    })],
    content: '<p>Paragraph</p>',
    editorProps: { handleScrollToSelection: () => true },
  });
  try {
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue(new DOMRect(10, 10, 0, 20));
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', {
        key, code: 'Digit7', keyCode: 55, shiftKey: true, ...mod, bubbles: true, cancelable: true,
      });
      editor.view.dom.dispatchEvent(event);
      return event;
    };
    const event = press('/');
    expect(event.defaultPrevented).toBe(true);
    expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(document.querySelector('.md-slash')).toBeTruthy();
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(press('&').defaultPrevented).toBe(true);
    expect(editor.state.doc.firstChild?.type.name).toBe('orderedList');
  } finally {
    editor.destroy();
    document.body.replaceChildren();
    stub.mockRestore();
  }
});
