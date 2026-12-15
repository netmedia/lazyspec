// Exercise selection capture for an explicit reattachment into a different document.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import type { HostMessage, WebviewMessage } from '../../protocol';
import { ghostSourceHash } from '../../shared/ghostSource';
import { extensions } from '../markdown/schema';
import { onEditorUpdate, startSync } from '../sync';
import { mountBookmarks } from './bookmarks';

const post = vi.hoisted(() => {
  const postMessage = vi.fn<(message: WebviewMessage) => void>();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }));
  return postMessage;
});
const send = (data: HostMessage) => window.dispatchEvent(new MessageEvent('message', { data }));

it.each([false, true])('captures the destination selection for Re-attach Here (pending paste %s)', async pendingPaste => {
  vi.useFakeTimers();
  post.mockClear();
  const page = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: page, extensions: extensions(), onUpdate: onEditorUpdate });
  startSync(editor, page, () => {}, () => {});
  const bookmarks = mountBookmarks(editor, () => {});
  const source = 'Destination with pasted text.\n';
  try {
    send({ type: 'update', version: 1, markdown: pendingPaste ? source.replace('pasted text', '') : source });
    send({ type: 'bookmarksState', revision: 0, anchors: [] });
    await Promise.resolve();
    const from = 1 + source.indexOf('pasted');
    if (pendingPaste) editor.commands.insertContentAt(from, 'pasted text');
    editor.commands.setTextSelection({ from, to: from + 'pasted text'.length });
    send({ type: 'annotationReattachRequest', requestId: 7, id: 'existing-comment' });
    editor.commands.setTextSelection(1);
    vi.advanceTimersByTime(60);
    expect(post).toHaveBeenCalledWith(expect.objectContaining({
      type: 'annotationReattachTarget', requestId: 7, sourceHash: ghostSourceHash(source),
      anchor: expect.objectContaining({ id: 'existing-comment', quote: expect.objectContaining({ exact: 'pasted text' }) }),
    }));
    const messages = post.mock.calls.map(([message]) => message);
    expect(messages.some(message => message.type === 'bookmarkPut')).toBe(false);
    const edit = messages.findIndex(message => message.type === 'edit');
    if (pendingPaste) {
      expect(edit).toBeGreaterThanOrEqual(0);
      expect(edit).toBeLessThan(messages.findIndex(message => message.type === 'annotationReattachTarget'));
    } else expect(edit).toBe(-1);
  } finally {
    bookmarks.dispose();
    editor.destroy();
    page.remove();
    vi.useRealTimers();
  }
});
