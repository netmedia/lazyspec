// The view retains natural geometry only after a paint and invalidates distant edits before rendering them.
import { Editor } from '@tiptap/core';
import { afterEach, expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { mountBlockLayout } from './blockLayout';

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  document.body.replaceChildren();
  document.body.classList.remove('vscode-using-screen-reader', 'md-embedded');
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('keeps visible inline typing local and unlocks replacements, splits, zoom, and offscreen decoration changes', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('CSS', { supports: () => true });
  const resizeCallbacks: ResizeObserverCallback[] = [];
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: ResizeObserverCallback) { resizeCallbacks.push(callback); }
    observe() {}
    disconnect() {}
  });
  const page = document.body.appendChild(document.createElement('main'));
  const long = { type: 'doc', content: Array.from({ length: 2500 }, (_, i) =>
    ({ type: 'paragraph', content: [{ type: 'text', text: i ? 'Far' : 'Near' }] })) };
  editor = new Editor({ element: page, extensions: extensions(), editorProps: { handleScrollToSelection: () => true }, content: '<p>Near</p><p>Far</p>' });
  const root = editor.view.dom;
  let zoom = 1;
  Object.defineProperties(root, {
    currentCSSZoom: { get: () => zoom },
    isContentEditable: { get: () => true },
  });
  mountBlockLayout(editor, page);
  const retained = () => page.classList.contains('md-retain-block-layout');
  const paint = async () => {
    await Promise.resolve();
    vi.advanceTimersToNextFrame();
    await Promise.resolve();
    vi.advanceTimersToNextFrame();
    await Promise.resolve();
  };
  root.focus();
  await paint();
  expect(retained()).toBe(false);
  expect(resizeCallbacks.length).toBe(0);
  document.body.classList.add('vscode-using-screen-reader');
  editor.commands.setContent(long);
  await paint();
  expect(retained()).toBe(false);
  document.body.classList.remove('vscode-using-screen-reader');
  expect(retained()).toBe(false);
  await paint();
  expect(retained()).toBe(true);
  editor.commands.setTextSelection(1);
  vi.spyOn(root.children[0], 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 60, 300, 30));
  editor.commands.insertContent('x');
  expect(retained()).toBe(true);
  await Promise.resolve();
  expect(retained()).toBe(true);

  editor.commands.splitBlock();
  expect(retained()).toBe(false);
  await paint();
  expect(retained()).toBe(true);
  root.lastElementChild!.setAttribute('data-change', 'true');
  await Promise.resolve();
  expect(retained()).toBe(false);
  await paint();
  expect(retained()).toBe(true);
  editor.commands.setContent({ ...long, content: long.content.map((p, i) => i ? p :
    { type: 'paragraph', content: [{ type: 'text', text: 'Replacement' }] }) });
  expect(retained()).toBe(false);
  await paint();
  expect(retained()).toBe(true);
  editor.commands.selectAll();
  expect(retained()).toBe(false);
  await paint();
  expect(retained()).toBe(false);
  editor.commands.setTextSelection(1);
  await paint();
  expect(retained()).toBe(true);

  zoom = 1.25;
  window.dispatchEvent(new Event('resize'));
  await paint();
  expect(retained()).toBe(false);
  zoom = 1;
  window.dispatchEvent(new Event('md-settings'));
  await paint();
  expect(retained()).toBe(true);
  document.body.classList.add('vscode-using-screen-reader');
  await paint();
  expect(retained()).toBe(false);
  document.body.classList.remove('vscode-using-screen-reader');
  await paint();
  expect(retained()).toBe(true);
  root.blur();
  expect(retained()).toBe(false);
  root.focus();
  await paint();
  expect(retained()).toBe(true);
  editor.commands.setContent('<p>Small again.</p>');
  await paint();
  expect(retained()).toBe(false);
  expect(resizeCallbacks.length).toBeGreaterThan(0);
});

it('preserves ordinary layout in embedded editors without a VS Code screen-reader signal', () => {
  document.body.classList.add('md-embedded');
  vi.stubGlobal('CSS', { supports: () => true });
  const register = vi.fn();
  vi.stubGlobal('ResizeObserver', class { constructor() { register(); } observe() {} disconnect() {} });
  const page = document.body.appendChild(document.createElement('main'));
  editor = new Editor({ element: page, extensions: extensions() });
  register.mockClear();
  mountBlockLayout(editor, page);
  expect(register).not.toHaveBeenCalled();
});
