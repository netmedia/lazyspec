// Exercise bookmark commands, persistence messages and markers through the editor and sync bridge.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import type { HostMessage, WebviewMessage } from '../../protocol';
import { publishStripMapping } from '../minimap/stripMapping';
import { extensions } from '../markdown/schema';
import { onEditorUpdate, startSync } from '../sync';
import { mountBookmarks, toggleBookmark } from './bookmarks';

const post = vi.hoisted(() => {
  const postMessage = vi.fn<(message: WebviewMessage) => void>();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }));
  return postMessage;
});

const send = (data: HostMessage) => window.dispatchEvent(new MessageEvent('message', { data }));
const latest = <T extends WebviewMessage['type']>(type: T) =>
  post.mock.calls.slice().reverse().map(([message]) => message).find((message): message is Extract<WebviewMessage, { type: T }> => message.type === type);

it('toggles at the caret, stops handled keys, wraps, and restores a removed gutter bookmark', () => {
  vi.useFakeTimers();
  const page = document.body.appendChild(document.createElement('div'));
  const ruler = document.body.appendChild(document.createElement('div'));
  ruler.className = 'md-change-ruler';
  ruler.innerHTML = '<div class="md-change-marker-track"></div>';
  const editor = new Editor({ element: page, extensions: extensions(), onUpdate: onEditorUpdate });
  const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
  vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 100, right: 100, top: 100, bottom: 124 });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(100, this.textContent === 'First' ? 100 : this.textContent === 'Last' ? 600 : 300, 450, 24);
  });
  const tick = () => vi.advanceTimersByTime(20);
  startSync(editor, page, () => {}, () => {});
  const bookmarks = mountBookmarks(editor, () => {});
  try {
    send({ type: 'update', version: 1, markdown: 'First\n\n## Section\n\nLast\n' });
    send({ type: 'bookmarksState', revision: 0, anchors: [] });
    const doc = editor.state.doc;
    const bubble = vi.fn();
    window.addEventListener('keydown', bubble);
    const key = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, altKey: true, ctrlKey: true, code: 'KeyK' });
    editor.view.dom.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    expect(bubble).not.toHaveBeenCalled();
    window.removeEventListener('keydown', bubble);
    tick();
    const first = latest('bookmarkPut')!.anchor;
    expect(first).toMatchObject({ index: 0, preview: 'First' });
    send({ type: 'bookmarksState', revision: 1, anchors: [first] });

    const lastPos = doc.child(0).nodeSize + doc.child(1).nodeSize + 1;
    toggleBookmark(editor, lastPos);
    tick();
    const last = latest('bookmarkPut')!.anchor;
    expect(last).toMatchObject({ index: 2, preview: 'Last' });
    send({ type: 'bookmarksState', revision: 2, anchors: [first, last] });
    tick();

    publishStripMapping(editor.view.dom, { projection: { scaleY: .1, pageHeight: 1000, dpr: 1 }, contentTop: 0 });
    expect(bookmarks.layout()).toMatchObject([{ kind: 'bookmark', top: 100 }, { kind: 'bookmark', top: 600 }]);
    expect(ruler.querySelectorAll('.md-bookmark-ruler-ticks span')).toHaveLength(2);
    send({ type: 'bookmarkCommand', action: 'list' });
    tick();
    expect(latest('bookmarkItems')?.items.map(({ path, preview }) => [path, preview])).toEqual([['', 'First'], ['Section', 'Last']]);
    send({ type: 'bookmarkCommand', action: 'previous' });
    tick();
    expect(scroll).toHaveBeenLastCalledWith({ top: 600 - window.innerHeight * .3, behavior: 'instant' });
    expect(document.querySelector('.md-external-layer.md-external-fade')).not.toBeNull();
    send({ type: 'bookmarkCommand', action: 'next' });
    tick();
    expect(scroll).toHaveBeenLastCalledWith({ top: 100 - window.innerHeight * .3, behavior: 'instant' });

    document.querySelector<HTMLButtonElement>('.md-bookmark-glyph')!.click();
    tick();
    expect(latest('bookmarkRemove')).toEqual({ type: 'bookmarkRemove', id: first.id });
    send({ type: 'bookmarksState', revision: 3, anchors: [last] });
    tick();
    document.querySelector<HTMLButtonElement>('.md-toast.on button')!.click();
    tick();
    expect(latest('bookmarkPut')?.anchor).toEqual(first);
    expect(editor.state.doc).toBe(doc);
    expect(latest('edit')).toBeUndefined();

    send({ type: 'bookmarksState', revision: 4, anchors: [last, first] });
    send({ type: 'update', version: 2, markdown: 'Inserted\n\nFirst\n\n## Section\n\nLast\n', external: true });
    tick();
    const relocated = latest('bookmarkRelocate')!;
    expect(relocated).toMatchObject({ revision: 4, documentVersion: 2, anchors: [
      { id: last.id, index: 3 }, { id: first.id, index: 1 },
    ] });
    send({ type: 'bookmarksState', revision: 5, anchors: relocated.anchors });
    send({ type: 'update', version: 3, markdown: 'Inserted\n\nFirst\n\n## Section\n', external: true });
    tick();
    expect(latest('bookmarkRelocate')?.anchors).toMatchObject([{ id: first.id, index: 1 }]);
  } finally {
    bookmarks.dispose();
    editor.destroy();
    ruler.remove();
    page.remove();
    document.querySelector('.md-toast')?.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
