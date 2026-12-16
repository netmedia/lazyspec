// Verify the editor's bridge messages and VS Code contributions for switching views and saving.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import manifest from '../../package.json';
import { extensions } from './markdown/schema';
import { onEditorUpdate, setFrontmatter, startSync } from './sync';

const post = vi.hoisted(() => {
  const postMessage = vi.fn();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }));
  return postMessage;
});

it('uses the same view-switch chord in both VS Code contexts and supplies the Claude shortcuts', () => {
  const { keybindings, menus } = manifest.contributes;
  for (const command of ['mdEditor.switchToText', 'mdEditor.toggleView']) {
    expect(keybindings.filter(binding => binding.command === command)).toEqual([
      expect.objectContaining({ key: 'ctrl+shift+f8', mac: 'cmd+shift+f8' }),
    ]);
  }
  expect(keybindings.some(binding => binding.command === 'mdEditor.showSource')).toBe(false);
  expect(menus['editor/title']).toContainEqual(expect.objectContaining({
    command: 'mdEditor.switchToText', when: 'activeCustomEditorId == mdEditor.word',
  }));
  expect(keybindings).toContainEqual(expect.objectContaining({
    command: 'mdEditor.copyClaudeReference', key: 'alt+k', mac: 'ctrl+cmd+k',
  }));
});

it('routes view switching and Save once and passes through other modifiers on both platforms', () => {
  const page = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: page, extensions: extensions(), onUpdate: onEditorUpdate });
  const commit = vi.fn();
  startSync(editor, page, () => {}, commit);
  const receive = (data: object) => window.dispatchEvent(new MessageEvent('message', { data }));
  receive({ type: 'update', markdown: 'Paragraph\n', version: 1 });
  vi.spyOn(editor.view.dom.firstElementChild!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 30));
  const platform = vi.spyOn(navigator, 'platform', 'get');
  const forwarded = vi.fn();
  window.addEventListener('keydown', forwarded);
  const press = (init: KeyboardEventInit, altGraph = false) => {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    if (altGraph) vi.spyOn(event, 'getModifierState').mockImplementation(name => name === 'AltGraph');
    editor.view.dom.dispatchEvent(event);
    return event.defaultPrevented;
  };
  try {
    for (const name of ['MacIntel', 'Win32']) {
      platform.mockReturnValue(name);
      const mod = name === 'MacIntel' ? { metaKey: true } : { ctrlKey: true };
      const wrongMod = name === 'MacIntel' ? { ctrlKey: true } : { metaKey: true };
      post.mockClear();
      commit.mockClear();
      forwarded.mockClear();
      expect(press({ ...mod, altKey: true, key: 'm', code: 'KeyM' })).toBe(false);
      expect(press({ ...wrongMod, shiftKey: true, key: 'F8', code: 'F8' })).toBe(false);
      expect(press({ ...mod, shiftKey: true, key: 'F8', code: 'F8' }, true)).toBe(false);
      expect(press({ ...wrongMod, key: 's', code: 'KeyS' })).toBe(false);
      expect(press({ ...mod, key: 'x', code: 'KeyS' })).toBe(false);
      expect(press({ ...mod, key: 's', code: 'KeyS' }, true)).toBe(false);
      expect(post).not.toHaveBeenCalled();
      expect(commit).not.toHaveBeenCalled();
      expect(press({ ...mod, shiftKey: true, key: 'F8', code: 'F8' })).toBe(true);
      receive({ type: 'textSwitchCancelled' });
      expect(press({ ...mod, key: 's', code: 'KeyX' })).toBe(true);
      expect(post.mock.calls.flat()).toEqual([{ type: 'switchToText', line: 0 }, { type: 'saveDocument' }]);
      expect(commit).toHaveBeenCalledTimes(2);
      expect(forwarded).toHaveBeenCalledTimes(6);
    }

    post.mockClear();
    commit.mockImplementationOnce(() => setFrontmatter('---\nstatus: draft\n---\n'));
    editor.commands.insertContent('Pending ');
    expect(post).not.toHaveBeenCalled();
    receive({ type: 'prepareTextSwitch' });
    expect(post.mock.calls.flat()).toEqual([
      { type: 'edit', markdown: '---\nstatus: draft\n---\nPending Paragraph\n', baseVersion: 1, revision: 1 },
      { type: 'switchToText', line: 3, revision: 1 },
    ]);
  } finally {
    receive({ type: 'textSwitchCancelled' });
    window.removeEventListener('keydown', forwarded);
    platform.mockRestore();
    editor.destroy();
    page.remove();
  }
});
