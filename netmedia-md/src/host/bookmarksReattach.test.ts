// @vitest-environment node
// Exercise explicit cross-document reattachment from the annotation sidebar through durable storage.
import { api, author, base, context, mark, project, root, sidebar, textDocument } from './bookmarksTestFixture';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
import { ghostSourceHash } from '../shared/ghostSource';
import type { BookmarkAnchor, HostMessage } from '../protocol';
import { createBookmarks, isBookmarkMessage } from './bookmarks';

it('moves one detached comment only when the selected Word View answers a sidebar reattachment request', async () => {
  const original = 'the original document after a cut', pasted = 'the destination with pasted text';
  const old = path.join(root, 'first.md'), next = path.join(root, 'second.md');
  await Promise.all([fs.writeFile(old, original), fs.writeFile(next, pasted)]);
  const attach = createBookmarks(context(), base, author);
  const oldDoc = { ...textDocument(old), getText: () => original };
  const newDoc = { ...textDocument(next), getText: () => pasted };
  const send = vi.fn<(message: HostMessage) => void>();
  const first = attach(oldDoc, vi.fn(), () => false);
  const second = attach(newDoc, send, () => true);
  await first.start();
  const quote = { type: 'TextQuoteSelector' as const, exact: 'cut text', prefix: 'old ', suffix: '' };
  const comment: BookmarkAnchor = { ...mark('comment'), type: 'comment', name: 'Discuss', note: 'Check the price',
    detached: true, quote, targetNode: 'paragraph', endQuote: quote, status: 'resolved' };
  await first.receive({ type: 'bookmarkPut', anchor: comment });
  await first.receive({ type: 'annotationReply', id: comment.id, text: 'Keep this conversation' });
  await second.start();
  expect(sidebar.files().map(file => file.uri.fsPath)).toEqual([old]);

  const ask = async () => {
    await sidebar.open(oldDoc.uri, comment.id, 'reattach');
    const request = send.mock.lastCall?.[0];
    if (request?.type !== 'annotationReattachRequest') throw Error('Expected the active Word View to receive a request');
    return request.requestId;
  };
  const requestId = await ask();
  const selected = { ...mark(comment.id, 0), quote: { ...quote, exact: 'pasted text', prefix: 'with ' }, name: 'Unexpected metadata' };
  const response = { type: 'annotationReattachTarget' as const, requestId, anchor: selected, sourceHash: ghostSourceHash(pasted) };
  expect(isBookmarkMessage(response)).toBe(true);
  expect(isBookmarkMessage({ ...response, sourceHash: -1 })).toBe(false);
  await first.receive(response);
  await second.receive({ ...response, requestId: requestId + 1 });
  expect(sidebar.files()[0].uri.fsPath).toBe(old);
  await second.receive({ ...response, sourceHash: ghostSourceHash('older source') });
  expect(api.info).toHaveBeenCalledWith(expect.stringContaining('target changed'));
  await second.receive(response);
  expect(sidebar.files()[0].uri.fsPath).toBe(old);

  await second.receive({ ...response, requestId: await ask() });
  expect(sidebar.files().map(file => file.uri.fsPath)).toEqual([next]);
  const reloaded = project();
  await reloaded.ready;
  const row = reloaded.rows.get(comment.id);
  expect(row).toMatchObject({ source: next, meta: { author: 'Ada <ada@example.org>' }, anchor: {
    name: comment.name, note: comment.note, status: comment.status, quote: selected.quote, replies: [{ text: 'Keep this conversation' }],
  } });
  expect(row?.anchor?.detached).toBeUndefined();
  expect(row?.anchor?.targetNode).toBeUndefined();
  expect(row?.anchor?.endQuote).toBeUndefined();
  first.dispose();
  second.dispose();
});
