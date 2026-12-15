// Exercise detached selectors across actual editor transactions, bridge snapshots and a reopened projection.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import type { BookmarkAnchor, HostMessage, WebviewMessage } from '../../protocol';
import { rejectedEdits } from '../changes/reviewText';
import { extensions } from '../markdown/schema';
import { startSync } from '../sync';
import { mountBookmarks, toggleBookmark } from './bookmarks';

const post = vi.hoisted(() => {
  const postMessage = vi.fn<(message: WebviewMessage) => void>();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }));
  return postMessage;
});
const send = (data: HostMessage) => window.dispatchEvent(new MessageEvent('message', { data }));
function last<T extends WebviewMessage['type']>(type: T) {
  return post.mock.calls.map(([m]) => m).reverse().find((m): m is Extract<WebviewMessage, { type: T }> => m.type === type);
}

it('retains the last good selectors and recovers after undo, restore or opening the restored document', () => {
  vi.useFakeTimers();
  const page = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: page, extensions: extensions() });
  startSync(editor, page, () => {}, () => {});
  const mount = () => mountBookmarks(editor, () => {});
  let marks = mount();
  const tick = () => vi.advanceTimersByTime(60);
  const text = 'The annotated paragraph with enough words to exercise both endpoint quotes of this long selection.';
  const source = 'Beginning\n\n' + text + '\n\nEnd\n';
  let revision = 0, version = 1;
  try {
    send({ type: 'update', version, markdown: source });
    send({ type: 'bookmarksState', revision, anchors: [] });
    const from = editor.state.doc.child(0).nodeSize + 1, to = from + text.length;
    toggleBookmark(editor, from + 5);
    tick();
    const anchor = { ...last('bookmarkPut')!.anchor, type: 'comment' as const, note: 'Keep my comment' };
    expect(anchor.targetNode).toBe('paragraph');
    expect(anchor.quote?.prefix).toContain('Beginning');
    expect(anchor.endQuote?.suffix).toContain('End');
    const snapshot = (a: BookmarkAnchor) =>
      send({ type: 'bookmarksState', revision: ++revision, anchors: [a] });
    snapshot(anchor);
    tick();

    editor.commands.deleteRange({ from, to });
    send({ type: 'bookmarkDocumentVersion', version: ++version });
    tick();
    const detached = last('bookmarkRelocate')!.anchors[0];
    expect(detached).toEqual({ ...anchor, detached: true });
    snapshot(detached);
    tick();
    expect(editor.commands.undo()).toBe(true);
    send({ type: 'bookmarkDocumentVersion', version: ++version });
    tick();
    expect(last('bookmarkRelocate')).toMatchObject({ documentVersion: version, anchors: [anchor] });
    expect(last('bookmarkRelocate')?.anchors[0]).not.toHaveProperty('detached');
    snapshot(anchor);
    tick();

    // Both git restore and Restore Change deliver the resulting TextDocument via update.
    const deleted = source.replace(text + '\n\n', '');
    send({ type: 'update', markdown: deleted, version: ++version, external: true });
    tick();
    expect(last('bookmarkRelocate')?.anchors[0]).toEqual(detached);
    marks.dispose();
    marks = mount();
    snapshot(structuredClone(detached));
    send({ type: 'bookmarkDocumentVersion', version });
    tick();
    const offset = source.indexOf(text);
    const [restore] = rejectedEdits(source, deleted, [
      { baseFrom: offset, baseTo: offset + text.length + 2, from: offset, to: offset },
    ], '\n');
    const restored = deleted.slice(0, restore.from) + restore.text + deleted.slice(restore.to);
    expect(restored).toBe(source);
    send({ type: 'update', markdown: restored, version: ++version, external: true });
    tick();
    expect(last('bookmarkRelocate')?.anchors[0]).toEqual(anchor);

    marks.dispose();
    marks = mount();
    snapshot(detached);
    send({ type: 'bookmarkDocumentVersion', version });
    tick();
    expect(last('bookmarkRelocate')).toMatchObject({ revision, documentVersion: version, anchors: [anchor] });
    expect(post.mock.calls.some(([m]) => m.type === 'bookmarkRemove')).toBe(false);
  } finally {
    marks.dispose();
    editor.destroy();
    page.remove();
    vi.useRealTimers();
  }
});
