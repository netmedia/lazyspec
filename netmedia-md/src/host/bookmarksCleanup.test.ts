// Exercise the cleanup commands against real annotation sidecars and filesystem state.
// @vitest-environment node
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { expect, it, vi } from 'vitest';
import { api, author, base, context, mark, project, root, uri } from './bookmarksTestFixture';
import { workspace } from 'vscode';
import { createBookmarks } from './bookmarks';

async function fixture() {
  const store = project();
  await store.ready;
  const present = path.join(root, 'present.md');
  const missing = path.join(root, 'missing.md');
  const unavailable = path.join(root, 'unmounted', 'unavailable.md');
  await fs.writeFile(present, 'Text that is still here.');
  const quote = { type: 'TextQuoteSelector' as const, exact: 'The original text.', prefix: '', suffix: '' };
  store.put(present, 'comment', {
    ...mark('comment'), detached: true, quote, type: 'comment', status: 'resolved', note: 'Keep my note.',
    replies: [{ author: 'Ada', date: '2026-01-02T03:04:05.000Z', text: 'Keep this reply too.' }],
  });
  store.put(present, 'attached', mark('attached'));
  store.put(missing, 'missing', mark('missing'));
  store.put(unavailable, 'unavailable', { ...mark('unavailable'), detached: true, quote });
  store.put(missing, 'pending', { ...mark('pending'), type: 'suggestion', status: 'open',
    suggestion: { original: quote.exact, proposed: 'New text.', selector: quote } });
  await store.flush();
  const paths = new Map([...store.rows].map(([id, row]) => [id, row.filename!]));
  const filenames = (id: string) => paths.get(id)!;
  const commentFile = filenames('comment');
  const customBytes = (await fs.readFile(commentFile, 'utf8'))
    .replace('v: 1', '# Keep this YAML comment\nv: 1').replaceAll('\n', '\r\n');
  await fs.writeFile(commentFile, customBytes);
  const before = new Map(await Promise.all([...store.rows.keys()].map(async id => [id, await fs.readFile(filenames(id))] as const)));
  createBookmarks(context(), base, author);
  return { present, missing, filenames, before, run: () => api.commands.get('mdEditor.annotations.removeLost')!() };
}

it('counts lost rows by type, excludes attached, unavailable and pending rows, and undoes the batch byte for byte', async () => {
  const { run, filenames, before } = await fixture();
  api.warning.mockResolvedValueOnce('Remove');
  api.info.mockImplementationOnce(async () => {
    for (const id of ['comment', 'missing']) await expect(fs.stat(filenames(id))).rejects.toMatchObject({ code: 'ENOENT' });
    for (const id of ['attached', 'pending', 'unavailable']) expect(await fs.readFile(filenames(id))).toEqual(before.get(id));
    return 'Undo';
  });
  await run();
  expect(api.warning).toHaveBeenCalledExactlyOnceWith(
    expect.stringMatching(/^Remove 2 lost annotations \((?:1 comment with notes or replies, 1 bookmark|1 bookmark, 1 comment with notes or replies)\)\?$/),
    { modal: true }, 'Remove',
  );
  expect(api.info).toHaveBeenCalledExactlyOnceWith('Removed 2 lost annotations.', 'Undo');
  for (const [id, bytes] of before) expect(await fs.readFile(filenames(id))).toEqual(bytes);
});

it('removes only the selected file’s lost rows when invoked from a file node', async () => {
  const { present, filenames, before } = await fixture();
  api.warning.mockResolvedValueOnce('Remove');
  await api.commands.get('mdEditor.annotations.removeLostInFile')!({ kind: 'file', uri: uri(present), group: 'bookmark' });
  expect(api.warning).toHaveBeenCalledExactlyOnceWith('Remove 1 lost annotation (1 comment with notes or replies)?', { modal: true }, 'Remove');
  await expect(fs.stat(filenames('comment'))).rejects.toMatchObject({ code: 'ENOENT' });
  for (const id of ['attached', 'missing', 'pending', 'unavailable']) expect(await fs.readFile(filenames(id))).toEqual(before.get(id));
});

it('keeps every sidecar byte for byte on Cancel', async () => {
  const { run, filenames, before } = await fixture();
  api.warning.mockResolvedValueOnce(undefined);
  await run();
  expect(api.warning).toHaveBeenCalledOnce();
  expect(api.info).not.toHaveBeenCalled();
  for (const [id, bytes] of before) expect(await fs.readFile(filenames(id))).toEqual(bytes);
});

it('keeps rows when the parent of a missing source cannot be read', async () => {
  const { run, filenames, before } = await fixture();
  const deny = vi.spyOn(workspace.fs, 'readDirectory').mockRejectedValue(Object.assign(Error('Denied'), { code: 'NoPermissions' }));
  api.warning.mockResolvedValueOnce('Remove');
  try { await run(); }
  finally { deny.mockRestore(); }
  expect(api.warning).toHaveBeenCalledExactlyOnceWith('Remove 1 lost annotation (1 comment with notes or replies)?', { modal: true }, 'Remove');
  expect(await fs.readFile(filenames('missing'))).toEqual(before.get('missing'));
});

it('keeps rows when the target or source returns during confirmation', async () => {
  const { run, present, missing, filenames, before } = await fixture();
  api.warning.mockImplementationOnce(async () => {
    await Promise.all([fs.writeFile(present, 'The original text.'), fs.writeFile(missing, 'The file returned.')]);
    return 'Remove';
  });
  await run();
  expect(api.info).toHaveBeenCalledExactlyOnceWith('No lost annotations were removed.');
  expect(await fs.readFile(filenames('comment'), 'utf8')).toContain('Keep my note.');
  expect(await fs.readFile(filenames('missing'))).toEqual(before.get('missing'));
});

it('keeps a row changed by another window after the final refresh', async () => {
  const { run, missing, filenames, before } = await fixture();
  const otherWindow = project();
  await otherWindow.ready;
  const readDirectory = workspace.fs.readDirectory;
  api.warning.mockImplementationOnce(() => {
    vi.spyOn(workspace.fs, 'readDirectory').mockImplementationOnce(async uri => {
      otherWindow.put(missing, 'missing', { ...mark('missing'), note: 'New note from the other window.' });
      await otherWindow.flush();
      return readDirectory(uri);
    });
    return 'Remove';
  });
  api.info.mockResolvedValueOnce('Undo');
  try { await run(); }
  finally { vi.mocked(workspace.fs.readDirectory).mockRestore(); }
  expect(api.info).toHaveBeenCalledExactlyOnceWith('Removed 1 lost annotation. Skipped 1.', 'Undo');
  expect(await fs.readFile(filenames('missing'), 'utf8')).toContain('New note from the other window.');
  expect(await fs.readFile(filenames('comment'))).toEqual(before.get('comment'));
});
