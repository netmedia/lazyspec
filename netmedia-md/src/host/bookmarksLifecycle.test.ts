// @vitest-environment node
// Exercise rename, reopen and restoration through the registered host listeners and real sidecar storage.
import { api, author, base, context, mark, metadata, project, root, sidebar, textDocument, uri } from './bookmarksTestFixture';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
import type { HostMessage } from '../protocol';
import { createBookmarks } from './bookmarks';
import { annotationProjection } from './bookmarksProjection';

it('skips orphan adoption on typing and retries an open document when the orphan set changes', async () => {
  const store = project();
  await store.ready;
  const source = path.join(root, 'later.md'), opened = path.join(root, 'open.md');
  const text = 'Find the unique paragraph.';
  await Promise.all([fs.writeFile(source, text), fs.writeFile(opened, text)]);
  const projection = await annotationProjection(text);
  store.put(source, 'match', projection.importMark('match', { kind: 'todo', file: source, quote: 'unique paragraph', note: 'Keep', resolved: false }));
  store.put(path.join(root, 'missing.md'), 'unrelated', { ...mark('unrelated'), unanchored: true });
  await store.flush();
  const doc = textDocument(opened, text);
  const read = vi.spyOn(doc, 'getText');
  createBookmarks(context(), base, author);
  api.nativeDocuments.push(doc);
  await api.opened(doc);
  await api.opened(doc);
  expect(read).toHaveBeenCalledTimes(1);
  for (const version of [9, 10]) {
    Object.assign(doc, { version });
    api.changed({ document: doc, contentChanges: [{}] });
    await new Promise(resolve => setTimeout(resolve, 110));
  }
  expect(read).toHaveBeenCalledTimes(1);
  await fs.unlink(source);
  sidebar.sourceFilesChanged?.();
  await vi.waitFor(() => expect(sidebar.files().find(file => file.uri.fsPath === opened)?.anchors[0]?.id).toBe('match'));
  expect(read).toHaveBeenCalledTimes(2);
});

it('inspects a newly created Markdown file with orphan candidates', async () => {
  const store = project();
  await store.ready;
  const source = path.join(root, 'missing.md'), created = path.join(root, 'created.md');
  const text = 'Find the original paragraph.';
  const projection = await annotationProjection(text);
  store.put(source, 'one', projection.importMark('one', { kind: 'todo', file: source, quote: 'original paragraph', note: 'Keep', resolved: false }));
  await store.flush();
  await fs.writeFile(created, text);
  createBookmarks(context(), base, author);
  api.document.mockResolvedValueOnce(textDocument(created, text));
  sidebar.sourceFilesChanged?.(uri(created));
  await vi.waitFor(() => expect(sidebar.files()[0]?.uri.fsPath).toBe(created));
});

it('updates both open views when VS Code renames a file before its sidecar flushes', async () => {
  const before = path.join(root, 'first.md'), after = path.join(root, 'second.md');
  await fs.writeFile(before, 'original');
  const attach = createBookmarks(context(), base, author);
  const oldMessages: HostMessage[] = [], newMessages: HostMessage[] = [];
  const original = attach(textDocument(before), m => oldMessages.push(m), () => false);
  const destination = attach(textDocument(after), m => newMessages.push(m), () => true);
  await Promise.all([original.start(), destination.start()]);
  const note = { ...mark('chapter'), type: 'comment' as const, note: 'Keep my note' };
  await original.receive({ type: 'bookmarkPut', anchor: note });
  await fs.rename(before, after);
  await api.renamed({ files: [{ oldUri: uri(before), newUri: uri(after) }] });
  expect(oldMessages.at(-1)).toMatchObject({ type: 'bookmarksState', anchors: [] });
  expect(newMessages.at(-1)).toMatchObject({ type: 'bookmarksState', anchors: [note] });
  const sidecar = await sidebar.sidecar(uri(after), note.id);
  expect(metadata(await fs.readFile(sidecar!.fsPath, 'utf8')).file).toBe('second.md');
});

it('preserves selectors through a partial detach, source deletion, refresh and native-editor restore', async () => {
  const source = path.join(root, 'chapter.md');
  const markdown = 'Original sentence with the quoted target.';
  await fs.writeFile(source, markdown);
  const note = (await annotationProjection(markdown)).importMark('comment', {
    kind: 'todo', line: 1, quote: 'quoted target', file: 'chapter.md', note: 'Keep me', resolved: false,
  });
  const messages: HostMessage[] = [];
  const attach = createBookmarks(context(), base, author);
  const view = attach(textDocument(source, markdown), m => messages.push(m), () => true);
  await view.start();
  await view.receive({ type: 'bookmarkPut', anchor: note });
  const latest = messages.filter(m => m.type === 'bookmarksState').at(-1)!;
  await view.receive({ type: 'bookmarkRelocate', revision: latest.revision, documentVersion: 8,
    anchors: [{ ...note, detached: true, quote: undefined, position: undefined }] });
  view.dispose();
  await fs.unlink(source);
  await sidebar.refresh();
  expect(sidebar.files()[0].anchors).toMatchObject([{ ...note, detached: true }]);
  const sidecar = await sidebar.sidecar(uri(source), note.id);
  expect(metadata(await fs.readFile(sidecar!.fsPath, 'utf8')).anchor).toMatchObject({
    quote: note.quote, position: note.position, fingerprint: note.fingerprint, preview: note.preview, detached: true,
  });
  await fs.writeFile(source, markdown);
  await api.opened(textDocument(source, markdown));
  const recovered = sidebar.files()[0].anchors[0];
  expect(recovered).toMatchObject({ id: note.id, quote: note.quote, note: 'Keep me' });
  expect(recovered.detached).toBeUndefined();
  expect(metadata(await fs.readFile(sidecar!.fsPath, 'utf8')).anchor).not.toHaveProperty('detached');
});

it('adopts an external rename through the native Markdown open event and keeps a live original on copy', async () => {
  const source = path.join(root, 'old.md'), copy = path.join(root, 'copy.md'), moved = path.join(root, 'new.md');
  const text = 'Find this distinctive selection again.';
  await fs.writeFile(source, text);
  const attach = createBookmarks(context(), base, author);
  const note = (await annotationProjection(text)).importMark('external', {
    kind: 'question', quote: 'distinctive selection', file: 'old.md', note: 'Why?', resolved: false,
  });
  const view = attach(textDocument(source, text), vi.fn(), () => true);
  await view.start();
  await view.receive({ type: 'bookmarkPut', anchor: note });
  await fs.copyFile(source, copy);
  await api.opened(textDocument(copy, text));
  expect(sidebar.files()[0].uri.fsPath).toBe(source);
  view.dispose();
  await fs.rename(source, moved);
  sidebar.sourceFilesChanged?.();
  await api.opened(textDocument(moved, text));
  expect(sidebar.files().map(file => file.uri.fsPath)).toEqual([moved]);
  expect(sidebar.files()[0].anchors[0]).toMatchObject({ id: note.id, note: 'Why?' });
});

it('routes case-only renames to the replacement document while its previous view is closing', async () => {
  const old = path.join(root, 'Draft.md'), next = path.join(root, 'DRAFT.md');
  await fs.writeFile(old, 'Keep');
  const attach = createBookmarks(context(), base, author);
  const oldView = attach(textDocument(old, 'Keep'), vi.fn(), () => true);
  await oldView.start();
  await oldView.receive({ type: 'bookmarkPut', anchor: mark('case') });
  const messages: HostMessage[] = [];
  await fs.rename(old, next);
  const newView = attach(textDocument(next, 'Keep'), m => messages.push(m), () => true);
  await api.renamed({ files: [{ oldUri: uri(old), newUri: uri(next) }] });
  await newView.start();
  await oldView.receive({ type: 'bookmarkRemove', id: 'case' });
  oldView.dispose();
  await sidebar.open(uri(old), 'case', 'jump');
  expect(messages.at(-1)).toEqual({ type: 'bookmarkJump', id: 'case' });
  expect(sidebar.files()[0].uri.fsPath).toBe(next);
  await newView.receive({ type: 'bookmarkRemove', id: 'case' });
  await sidebar.refresh();
  expect(sidebar.files()).toEqual([]);
});
