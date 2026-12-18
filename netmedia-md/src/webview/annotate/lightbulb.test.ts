// Exercise keyboard routing, scroll hiding and actual annotation targets through the lightbulb.
import { Editor } from '@tiptap/core';
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';
import type { WebviewMessage } from '../../protocol';
import { mountBookmarks } from '../bookmarks/bookmarks';
import { extensions } from '../markdown/schema';
import { filterItems } from '../menus/popup';
import { commands } from '../menus/slash';

const post = vi.hoisted(() => {
  const postMessage = vi.fn<(message: WebviewMessage) => void>();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }));
  return postMessage;
});

let host: HTMLElement;
let editor: Editor;
let bookmarks: ReturnType<typeof mountBookmarks>;
let coordinates: MockInstance<Editor['view']['coordsAtPos']>;

beforeEach(() => {
  vi.useFakeTimers();
  host = document.body.appendChild(document.createElement('div'));
  editor = new Editor({
    element: host, extensions: extensions(),
    content: '<p>Earlier text</p><p>Bookmark this passage</p>',
  });
  coordinates = vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 100, right: 100, top: 100, bottom: 124 });
  bookmarks = mountBookmarks(editor, () => { bookmarks.layout(); });
  window.dispatchEvent(new MessageEvent('message', { data: { type: 'bookmarksState', revision: 0, anchors: [] } }));
  editor.view.focus();
  vi.advanceTimersByTime(20);
});

afterEach(() => {
  bookmarks.dispose();
  editor.destroy();
  document.getSelection()?.removeAllRanges();
  host.remove();
  document.querySelector('.md-toast')?.remove();
  post.mockClear();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function key(target: HTMLElement, value: string, modifiers: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: value, ...modifiers });
  target.dispatchEvent(event);
  return event;
}

function selectPassage() {
  const start = editor.state.doc.firstChild!.nodeSize + 1 + 9;
  editor.commands.setTextSelection({ from: start + 4, to: start });
  vi.advanceTimersByTime(20);
  return start;
}

it('positions at the start of a backward selection and restores visibility after scrolling without remeasuring', () => {
  const start = selectPassage();
  const bulb = host.querySelector<HTMLButtonElement>('.md-annotation-bulb')!;
  expect(coordinates).toHaveBeenCalledExactlyOnceWith(start, 1);
  expect(bulb.hidden).toBe(false);
  expect(bulb.style.top).toBe('112px');
  window.dispatchEvent(new Event('scroll'));
  window.dispatchEvent(new Event('scroll'));
  expect(bulb.hidden).toBe(true);
  window.dispatchEvent(new Event('scrollend'));
  expect(bulb.hidden).toBe(false);
  expect(coordinates).toHaveBeenCalledTimes(1);
});

it.each(['MacIntel', 'Win32'])('handles annotation shortcuts only with editor focus and a range on %s', platform => {
  // Remount to read the platform for this case.
  bookmarks.dispose();
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  bookmarks = mountBookmarks(editor, () => { bookmarks.layout(); });
  const dom = editor.view.dom;
  const mac = platform === 'MacIntel';
  const mod = { code: 'Period', metaKey: mac, ctrlKey: !mac };
  const reachedWorkbench = vi.fn();
  window.addEventListener('keydown', reachedWorkbench);
  try {
    const caret = key(dom, '.', mod);
    expect(caret.defaultPrevented).toBe(false);
    selectPassage();
    const outside = document.body.appendChild(document.createElement('button'));
    outside.focus();
    expect(key(outside, '.', mod).defaultPrevented).toBe(false);
    outside.remove();
    editor.view.focus();
    reachedWorkbench.mockClear();
    expect(key(dom, '.', mod).defaultPrevented).toBe(true);
    const menu = document.querySelector<HTMLElement>('.md-annotation-menu [role=menu]')!;
    expect(document.activeElement).toBe(menu);
    const bulb = host.querySelector('.md-annotation-bulb')!;
    expect(bulb.getAttribute('aria-keyshortcuts')).toBe(mac ? 'Meta+.' : 'Control+.');
    const [comment, bookmark] = menu.querySelectorAll<HTMLElement>('[role=menuitem]');
    expect(comment.title).toBe(mac ? 'Comment (⌥⌘M)' : 'Comment (Ctrl+Alt+M)');
    expect(bookmark.title).toBe(mac ? 'Bookmark (⌥⌘K)' : 'Bookmark (Ctrl+Alt+K)');
    expect(comment.querySelector('.md-hint')?.textContent).toBe('1');
    expect(bookmark.querySelector('.md-hint')?.textContent).toBe('2');
    key(menu, 'ArrowDown');
    expect(menu.getAttribute('aria-activedescendant')).toMatch(/-1$/);
    key(menu, 'Escape');
    expect(document.activeElement).toBe(dom);
    expect(document.querySelector('.md-annotation-menu')).toBeNull();
    expect(reachedWorkbench).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('keydown', reachedWorkbench);
  }
});

it.each(['MacIntel', 'Win32'])('opens a comment directly on the selected text on %s', platform => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  const mac = platform === 'MacIntel';
  const dom = editor.view.dom;
  const mod = { code: 'KeyM', altKey: true, metaKey: mac, ctrlKey: !mac };
  selectPassage();
  const input = dom.appendChild(document.createElement('input'));
  expect(key(input, 'm', mod).defaultPrevented).toBe(false);
  input.remove();
  key(dom, 'm', { ...mod, repeat: true });
  vi.advanceTimersByTime(60);
  expect(host.querySelector('[aria-label="Add annotation"]')).toBeNull();

  const reachedWorkbench = vi.fn();
  window.addEventListener('keydown', reachedWorkbench, { once: true });
  try {
    expect(key(dom, 'm', mod).defaultPrevented).toBe(true);
    expect(reachedWorkbench).not.toHaveBeenCalled();
  } finally {
    window.removeEventListener('keydown', reachedWorkbench);
  }
  vi.advanceTimersByTime(60);
  const form = host.querySelector('[aria-label="Add annotation"]')!;
  expect(form.querySelector('input[value=comment]:checked')).toBeTruthy();
  form.querySelector<HTMLTextAreaElement>('textarea')!.value = 'Check this.';
  form.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
  expect(post).toHaveBeenCalledWith({
    type: 'annotationPut', revision: 0,
    anchor: expect.objectContaining({ type: 'comment', quote: expect.objectContaining({ exact: 'this' }) }),
  });
});

it.each(['MacIntel', 'Win32'])('offers /comment next to /bookmark in edit mode on %s', platform => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  const mac = platform === 'MacIntel';
  host.id = 'editor';
  const slashHost = { saveImage: vi.fn(), listPages: async () => [], listImages: async () => [], listLinkTargets: async () => [] };
  const file = document.createElement('input');
  host.dataset.mode = 'drive';
  expect(commands(slashHost, file).map(command => command.title)).not.toContain('Comment');
  host.dataset.mode = 'edit';
  const items = commands(slashHost, file);
  const [bookmark, comment] = items.filter(item => item.section === 'Navigation');
  expect([bookmark, comment]).toMatchObject([
    { title: 'Bookmark', hint: mac ? '⌥⌘K' : 'Ctrl+Alt+K' },
    { title: 'Comment', hint: mac ? '⌥⌘M' : 'Ctrl+Alt+M' },
  ]);
  expect(filterItems(items, 'comment')).toContain(comment);
  comment.run(editor, 1);
  vi.advanceTimersByTime(60);
  expect(host.querySelector('[aria-label="Add annotation"] input[value=comment]:checked')).toBeTruthy();
});

it('bookmarks the selected text and opens the typed annotation editor with the menu number key', () => {
  selectPassage();
  const bulb = host.querySelector<HTMLButtonElement>('.md-annotation-bulb')!;
  bulb.click();
  let menu = document.querySelector<HTMLElement>('.md-annotation-menu [role=menu]')!;
  key(menu, 'ArrowDown');
  key(menu, 'Enter');
  vi.advanceTimersByTime(60);
  expect(post).toHaveBeenCalledWith({
    type: 'bookmarkPut', anchor: expect.objectContaining({ type: 'bookmark', index: 1, quote: expect.objectContaining({ exact: 'this' }) }),
  });
  expect(document.activeElement).toBe(editor.view.dom);
  bulb.click();
  menu = document.querySelector<HTMLElement>('.md-annotation-menu [role=menu]')!;
  key(menu, '1');
  vi.advanceTimersByTime(60);
  const form = host.querySelector('[aria-label="Add annotation"]')!;
  expect(form.querySelector('input[value=comment]:checked')).toBeTruthy();
});

it('uses the live mouse selection if the editor selection is one update behind', () => {
  editor.commands.setTextSelection({ from: 1, to: 8 });
  vi.advanceTimersByTime(20);
  const second = host.querySelectorAll('p')[1].firstChild!;
  document.getSelection()!.setBaseAndExtent(second, 9, second, 13);
  host.querySelector<HTMLButtonElement>('.md-annotation-bulb')!.click();
  vi.advanceTimersByTime(20);
  const menu = document.querySelector<HTMLElement>('.md-annotation-menu [role=menu]')!;
  key(menu, '2');
  vi.advanceTimersByTime(60);
  expect(post).toHaveBeenCalledWith({
    type: 'bookmarkPut', anchor: expect.objectContaining({ index: 1, quote: expect.objectContaining({ exact: 'this' }) }),
  });
});
