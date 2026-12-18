// @vitest-environment node
// Exercise rename and orphan recovery against real sidecars, filesystem state and Markdown selectors.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
import { api, root, temp, uri, project, mark, metadata, cleanup, base, author, context } from './bookmarksTestFixture';
import { workspace, type TextDocument, type Uri } from 'vscode';
import { publishAnnotationMove } from './bookmarksStorageMove';
import { createAnnotationMoves } from './bookmarksMoves';
import { annotationProjection } from './bookmarksProjection';
import { annotationSourceStat } from './bookmarksSourceStat';
import { AnnotationProject } from './bookmarksStorage';

function document(file: string, text: string) {
  return { uri: uri(file), version: 1, getText: () => text } as TextDocument;
}

it.each(['dirty sidecar moved', 'dirty source moved', 'already rescanned'])('saves a second window’s note by ID: %s', async mode => {
  const first = project();
  await first.ready;
  const old = path.join(root, 'old.md'), next = path.join(root, 'new.md');
  const note = { ...mark('thread'), type: 'comment' as const, note: 'Initial' };
  first.put(old, note.id, note);
  await first.flush();
  const second = project();
  await second.ready;
  const edit = { ...second.rows.get(note.id)!.anchor!, note: 'Second window edit' };
  if (mode !== 'already rescanned') second.put(old, note.id, edit);
  const reply = { author: 'Bo', date: '2025-01-02T03:04:05.000Z', text: 'First window reply' };
  first.put(old, note.id, { ...note, replies: [reply], status: 'resolved', name: mode === 'dirty source moved' ? undefined : 'Renamed' });
  await first.flush();
  const moves = createAnnotationMoves(() => [first], () => first);
  await moves.rename([{ oldUri: uri(old), newUri: uri(next) }]);
  const manual = path.join(first.dir, 'review-thread.md');
  if (mode === 'dirty sidecar moved') await fs.rename(first.rows.get(note.id)!.filename!, manual);
  if (mode === 'already rescanned') {
    await second.refresh();
    expect(second.rows.get(note.id)?.source).toBe(next);
    second.put(old, note.id, edit);
  }
  await second.flush();
  const reopened = project();
  await reopened.ready;
  expect([...reopened.rows.keys()]).toEqual([note.id]);
  expect(reopened.rows.get(note.id)).toMatchObject({ source: next, anchor: { note: edit.note, replies: [reply], status: 'resolved' } });
  if (mode === 'dirty sidecar moved') expect(reopened.rows.get(note.id)?.filename).toBe(manual);
});

it.each([true, false])('keeps the edit after a cross-project move (destination open: %s)', async available => {
  const other = path.join(temp, 'other');
  await fs.mkdir(other);
  const src = project(), dst = project('other', other);
  await Promise.all([src.ready, dst.ready]);
  const old = path.join(root, 'old.md'), next = path.join(other, 'new.md');
  const note = { ...mark('moved'), note: 'Original' };
  src.put(old, note.id, note);
  await src.flush();
  const peer = project('other', other);
  const editing = new AnnotationProject(root, 'writing', base, vi.fn(), api.log, author, () => available ? [peer] : []);
  cleanup.push(() => editing.dispose());
  await Promise.all([peer.ready, editing.ready]);
  editing.put(old, note.id, { ...editing.rows.get(note.id)!.anchor!, note: 'Pending edit' });
  expect(await src.moveRow(note.id, old, dst, next, note)).toBe(true);
  await editing.flush();
  await Promise.all([src.refresh(), dst.refresh()]);
  if (available) {
    expect(src.rows.size).toBe(0);
    expect(dst.rows.get(note.id)).toMatchObject({ source: next, anchor: { note: 'Pending edit' } });
  } else {
    expect(dst.rows.get(note.id)?.anchor?.note).toBe('Original');
    expect([...src.rows.values()]).toMatchObject([{ anchor: { note: 'Pending edit' } }]);
  }
});

it('treats a missing parent as unavailable and leaves its annotations on the share', async () => {
  const store = project();
  await store.ready;
  const old = path.join(root, 'share', 'draft.md'), copy = path.join(root, 'copy.md');
  const text = 'Keep this distinctive quote.';
  const projection = await annotationProjection(text);
  store.put(old, 'one', projection.importMark('one', { kind: 'todo', file: old, quote: 'distinctive quote', resolved: false, note: 'Keep' }));
  await store.flush();
  await fs.writeFile(copy, text);
  const opened = document(copy, text);
  const read = vi.spyOn(opened, 'getText');
  expect(await annotationSourceStat(uri(old))).toEqual({});
  await createAnnotationMoves(() => [store], () => store).recover(opened);
  expect(read).not.toHaveBeenCalled();
  expect(store.rows.get('one')?.source).toBe(old);
  await fs.mkdir(path.dirname(old));
  expect(await annotationSourceStat(uri(old))).toEqual({ missing: true });
});

it('continues a rename past lock failures, retries boundedly and recovers on the next open', async () => {
  const store = project();
  await store.ready;
  const ids = ['blocked', 'temporary', 'ok'];
  const from = (id: string) => path.join(root, id + '.md');
  const to = (id: string) => path.join(root, id + '-moved.md');
  for (const id of ids) {
    const text = 'Distinctive selection for ' + id;
    await fs.writeFile(to(id), text);
    const projection = await annotationProjection(text);
    store.put(from(id), id, projection.importMark(id, { kind: 'todo', file: from(id), quote: text, resolved: false, note: id }));
  }
  await store.flush();
  const transfer = store.moveRows.bind(store);
  const attempts: string[] = [];
  const lock = vi.spyOn(store, 'moveRows').mockImplementation(async (...args) => {
    const id = args[3][0].expected.id;
    attempts.push(id);
    if (id === 'blocked' || (id === 'temporary' && attempts.filter(a => a === id).length === 1)) throw Error('lock timeout');
    return transfer(...args);
  });
  const moves = createAnnotationMoves(() => [store], () => store);
  await moves.rename(ids.map(id => ({ oldUri: uri(from(id)), newUri: uri(to(id)) })));
  expect(attempts).toEqual(['blocked', 'temporary', 'ok', 'blocked', 'temporary', 'blocked']);
  expect(api.warning).toHaveBeenCalledTimes(1);
  const reopened = project();
  await reopened.ready;
  for (const id of ids) expect(reopened.rows.get(id)?.source).toBe(id === 'blocked' ? from(id) : to(id));
  lock.mockRestore();
  await createAnnotationMoves(() => [reopened], () => reopened).recover(document(to('blocked'), await fs.readFile(to('blocked'), 'utf8')));
  expect(reopened.rows.get('blocked')).toMatchObject({ source: to('blocked'), anchor: { note: 'blocked' } });
});

it('retries a confirmed folder rename after restart even when the old parent is gone', async () => {
  const store = project();
  await store.ready;
  const before = path.join(root, 'before'), after = path.join(root, 'after');
  const old = path.join(before, 'draft.md'), moved = path.join(after, 'draft.md');
  await fs.mkdir(before);
  await fs.writeFile(old, 'Draft');
  store.put(old, 'one', mark('one'));
  await store.flush();
  await fs.rename(before, after);
  const lock = vi.spyOn(store, 'moveRows').mockRejectedValue(Error('lock timeout'));
  const { workspaceState } = context();
  const moves = createAnnotationMoves(() => [store], () => store, workspaceState);
  await moves.rename([{ oldUri: uri(before), newUri: uri(after) }]);
  expect(lock).toHaveBeenCalledTimes(3);
  lock.mockRestore();
  const restarted = project();
  await restarted.ready;
  const recovery = createAnnotationMoves(() => [restarted], () => restarted, workspaceState);
  await recovery.recover(document(moved, 'Draft'));
  expect(restarted.rows.get('one')?.source).toBe(moved);
  expect(recovery.hasDeferredRename(uri(moved))).toBe(false);
});

it('moves all descendants across projects, preserving identity, custom metadata and replies', async () => {
  const other = path.join(temp, 'other');
  await fs.mkdir(other);
  api.roots.push(other);
  const a = project(), b = project('other', other);
  await Promise.all([a.ready, b.ready]);
  const chapter = path.join(root, 'Drafts', 'One.md');
  const nested = path.join(root, 'Drafts', 'Part', 'Two.md');
  const outsider = path.join(root, 'Drafts2', 'Keep.md');
  const reply = { author: 'Bo', date: '2025-01-02T03:04:05.000Z', text: 'Keep my reply' };
  const thread = { ...mark('comment'), type: 'comment' as const, replies: [reply] };
  a.put(chapter, thread.id, thread, false, { author: 'Author', custom: { flag: true } });
  a.put(nested, 'other', mark('other'));
  a.put(outsider, 'keep', mark('keep'));
  await a.flush();
  const moves = createAnnotationMoves(() => [a, b], (target: Uri) => target.fsPath.startsWith(other) ? b : a);
  await moves.rename([{ oldUri: uri(path.join(root, 'dRAFTs')), newUri: uri(path.join(other, 'Published')) }]);
  expect([...a.rows.keys()]).toEqual(['keep']);
  const reopened = project('other', other);
  await reopened.ready;
  expect(reopened.rows.get('other')?.source).toBe(path.join(other, 'Published', 'Part', 'Two.md'));
  const row = reopened.rows.get(thread.id)!;
  expect(row.source).toBe(path.join(other, 'Published', 'One.md'));
  expect(row.anchor?.replies).toEqual([reply]);
  expect(row.meta).toMatchObject({ author: 'Author', custom: { flag: true } });
});

it('persists file and case-only renames using the new spelling', async () => {
  const store = project();
  await store.ready;
  const from = path.join(root, 'Original.md'), next = path.join(root, 'Final.md');
  const moves = createAnnotationMoves(() => [store], () => store);
  store.put(from, 'one', mark('one'));
  await moves.rename([{ oldUri: uri(from), newUri: uri(next) }]);
  await moves.rename([{ oldUri: uri(next), newUri: uri(path.join(root, 'FINAL.md')) }]);
  const row = store.rows.get('one')!;
  expect(metadata(await fs.readFile(row.filename!, 'utf8')).file).toBe('FINAL.md');
  expect(row.anchor?.id).toBe('one');
});

it('keeps the original and a conflicting destination annotation intact', async () => {
  const from = path.join(root, 'a.md'), other = path.join(temp, 'other');
  await fs.mkdir(other);
  const to = path.join(other, 'b.md'), src = project(), dst = project('other', other);
  await Promise.all([src.ready, dst.ready]);
  const a = mark('one');
  src.put(from, 'uncontested', mark('uncontested'));
  src.put(from, a.id, a);
  dst.put(to, a.id, { ...a, note: 'different' });
  await Promise.all([src.flush(), dst.flush()]);
  const moves = createAnnotationMoves(() => [src, dst], () => dst);
  await moves.rename([{ oldUri: uri(from), newUri: uri(to) }]);
  expect(src.rows.get('uncontested')?.source).toBe(from);
  expect(dst.rows.has('uncontested')).toBe(false);
  expect(src.rows.get(a.id)?.anchor).toMatchObject(a);
  expect(dst.rows.get(a.id)?.anchor?.note).toBe('different');
});

it('recovers all rows only when one missing source has a strict majority of matching selectors', async () => {
  const store = project();
  await store.ready;
  const text = 'Fresh heading\n\nThe invoice is payable in euros.\n\nShipping is free.\n';
  const projection = await annotationProjection(text);
  const old = path.join(root, 'before.md'), now = path.join(root, 'after.md');
  const projectAnchor = (id: string, quote: string) => projection.importMark(id, { kind: 'todo', file: old, quote, note: id, resolved: false });
  for (const [id, quote] of [['one', 'payable in euros'], ['two', 'Shipping is free'], ['three', 'no longer here']]) {
    const anchor = projectAnchor(id, quote);
    store.put(old, id, { ...anchor, detached: true });
  }
  await store.flush();
  await fs.writeFile(now, text);
  const moves = createAnnotationMoves(() => [store], () => store);
  await moves.recover(document(now, text));
  const reopened = project();
  await reopened.ready;
  expect([...reopened.rows.values()].map(row => row.source)).toEqual([now, now, now]);
  expect(reopened.rows.get('one')?.anchor?.detached).toBeUndefined();
  expect(reopened.rows.get('two')?.anchor?.detached).toBeUndefined();
  expect(reopened.rows.get('three')?.anchor).toMatchObject({ note: 'three', detached: true, quote: { exact: 'no longer here' } });
});

it('retains rows when two orphans qualify, an old file exists, or its selectors do not match', async () => {
  const store = project();
  await store.ready;
  const text = 'The same unique quote in each orphan.\n';
  const projection = await annotationProjection(text);
  const to = path.join(root, 'opened.md');
  const oldA = path.join(root, 'missingA.md'), oldB = path.join(root, 'missingB.md');
  const add = (file: string, id: string) => store.put(file, id, projection.importMark(id, {
    kind: 'todo', file, quote: 'unique quote', note: 'preserve', resolved: false,
  }));
  add(oldA, 'a');
  add(oldB, 'b');
  const moves = createAnnotationMoves(() => [store], () => store);
  await fs.writeFile(to, text);
  await moves.recover(document(to, text));
  expect([...store.rows.values()].map(row => row.source)).toEqual([oldA, oldB]);
  await Promise.all([fs.writeFile(oldA, text), fs.writeFile(oldB, text)]);
  // Recheck the winning source immediately before writing, even with cached negative stats.
  await moves.recover(document(to, text));
  moves.invalidate();
  await moves.recover(document(to, text));
  await fs.unlink(oldA);
  moves.invalidate();
  await moves.recover(document(to, 'Unrelated content.\n'));
  expect([...store.rows.values()].map(row => row.source)).toEqual([oldA, oldB]);
  await store.flush();
});

it('does not interpret permission errors as missing evidence or parse the document if nothing is orphaned', async () => {
  const store = project();
  await store.ready;
  const old = path.join(root, 'keep.md');
  await fs.writeFile(old, 'hello');
  store.put(old, 'one', mark('one'));
  const moves = createAnnotationMoves(() => [store], () => store);
  const opened = document(path.join(root, 'new.md'), 'hello');
  const getText = vi.spyOn(opened, 'getText');
  const stat = vi.spyOn(workspace.fs, 'stat').mockRejectedValue(Object.assign(new Error('Denied'), { code: 'NoPermissions' }));
  try { await moves.recover(opened); }
  finally { stat.mockRestore(); }
  expect(getText).not.toHaveBeenCalled();
  expect(store.rows.get('one')?.source).toBe(old);
  await store.flush();
});

it('finishes every row when the document changes after the first atomic write', async () => {
  const files = ['first', 'second'].map(name => ({ file: path.join(temp, name), text: 'updated ' + name }));
  let version = 1;
  await expect(publishAnnotationMove(files, async (file, text) => {
    await fs.writeFile(file, text, { flag: 'wx' });
    version++;
  }, async () => version === 1)).resolves.toBe(true);
  for (const { file, text } of files) expect(await fs.readFile(file, 'utf8')).toBe(text);
});

it('rolls back earlier writes if publication of a later row fails, then allows a retry', async () => {
  const files = ['first', 'second'].map(name => ({
    oldFile: path.join(temp, name), oldText: 'original ' + name, file: path.join(temp, name), text: 'moved ' + name,
  }));
  for (const { oldFile, oldText } of files) await fs.writeFile(oldFile, oldText);
  await expect(publishAnnotationMove(files, async (file, text) => {
    if (file === files[1].file) throw Error('Could not write second row');
    await fs.writeFile(file, text);
  }, async () => true)).rejects.toThrow('second row');
  for (const { oldFile, oldText } of files) expect(await fs.readFile(oldFile, 'utf8')).toBe(oldText);
  expect(await publishAnnotationMove(files, (file, text) => fs.writeFile(file, text), async () => true)).toBe(true);
  for (const { file, text } of files) expect(await fs.readFile(file, 'utf8')).toBe(text);
});

it('rechecks a cached orphan after its selector matches and leaves a restored file in place', async () => {
  const store = project();
  await store.ready;
  const text = 'A distinctive paragraph.\n';
  const old = path.join(root, 'restored.md'), to = path.join(root, 'opened.md');
  await fs.writeFile(to, text);
  const projection = await annotationProjection(text);
  store.put(old, 'one', projection.importMark('one', {
    kind: 'todo', file: old, quote: 'distinctive paragraph', note: 'keep', resolved: false,
  }));
  const moves = createAnnotationMoves(() => [store], () => store);
  await moves.recover(document(to, 'Nothing matches.'));
  await fs.writeFile(old, text);
  await moves.recover(document(to, text));
  expect(store.rows.get('one')?.source).toBe(old);
  await store.flush();
});
