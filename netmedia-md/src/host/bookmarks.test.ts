// @vitest-environment node
// Home-folder storage, external edits, migration, split views and command routing.
import { api, root, base, sidebar, temp, cleanup, uri, context, project, mark, textDocument, author, markdown, metadata } from './bookmarksTestFixture';
import { expect, it, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { load } from 'js-yaml';
import manifest from '../../package.json';
import { MAX_BOOKMARKS, type BookmarkAnchor, type HostMessage } from '../protocol';
import { AnnotationProject, BOOKMARK_COMMANDS, createBookmarks, isBookmarkMessage } from './bookmarks';
import { bookmarkPicks } from './bookmarksView';

it('writes and renames a tiny, human-editable sidecar with identity, selectors and comment replies', async () => {
  const store = project();
  await store.ready;
  const source = path.join(root, 'chapters', 'pricing.md');
  const a: BookmarkAnchor = { ...mark('stable'), type: 'comment', name: 'Fix pricing', note: 'Check the currency.\n\nCompare invoices.',
    section: 'Draft › Pricing', status: 'resolved', quote: { type: 'TextQuoteSelector', exact: 'price', prefix: 'the ', suffix: ' went' },
    position: { type: 'TextPositionSelector', start: 5, end: 10 }, replies: [{ author: 'Bo', date: '2026-03-01T04:05:06.000Z', text: 'Looks good.\nAgreed.' }] };
  store.put(source, a.id, a);
  expect(await markdown(store.dir)).toEqual([]);
  await vi.waitFor(async () => expect(await markdown(store.dir)).toHaveLength(1));
  const filename = path.join(store.dir, (await markdown(store.dir))[0]);
  expect(path.basename(filename)).toMatch(/^fix-pricing-\w+\.md$/);
  const raw = await fs.readFile(filename, 'utf8');
  expect(raw).toContain('### Reply · Bo · 2026-03-01T04:05:06.000Z');
  expect(metadata(raw)).toMatchObject({ v: 1, id: 'stable', file: 'chapters/pricing.md', type: 'comment', motivation: 'commenting', name: 'Fix pricing',
    author: 'Ada <ada@example.org>', updatedBy: 'Ada <ada@example.org>', created: expect.stringMatching(/Z$/), status: 'resolved', anchor: { quote: a.quote, position: a.position } });
  expect(load(await fs.readFile(path.join(store.dir, '..', 'project.yaml'), 'utf8'))).toEqual({ name: 'writing', path: root });
  if (process.platform !== 'win32') expect((await fs.stat(store.dir)).mode & 0o777).toBe(0o700);
  const reopened = project();
  await reopened.ready;
  expect(reopened.rows.get(a.id)?.anchor).toMatchObject(a);
  reopened.put(source, a.id, { ...a, name: undefined });
  await reopened.flush();
  expect(await markdown(store.dir)).toEqual([expect.stringMatching(/^preview-stable-/)]);
  const renamed = path.join(store.dir, (await markdown(store.dir))[0]);
  expect(metadata(await fs.readFile(renamed, 'utf8'))).not.toHaveProperty('name');
  await vi.waitFor(() => expect(store.rows.get(a.id)).toMatchObject({ filename: renamed, anchor: { id: a.id, name: undefined } }), { timeout: 3500 });
  const replacement = renamed + '.tmp';
  await fs.writeFile(replacement, (await fs.readFile(renamed, 'utf8')).replace('Check the currency.', 'Check the exchange rate.'));
  await fs.rename(replacement, renamed);
  await vi.waitFor(() => expect(reopened.rows.get(a.id)?.anchor?.note).toContain('Check the exchange rate.'), { timeout: 3500 });
  reopened.put(source, a.id);
  await reopened.flush();
  await vi.waitFor(() => expect(store.rows.has(a.id)).toBe(false), { timeout: 3500 });
});

it('loads hand edits live, retains unknown keys, and leaves malformed or escaping files untouched', async () => {
  const store = project();
  await store.ready;
  const write = (filename: string, text: string) => fs.writeFile(path.join(store.dir, filename), text);
  const invalid = '---\nname: bad\nfile: ../outside.md\n---';
  await write('invalid.md', invalid);
  await write('draft.md', '---\nfile: chapter.md\nname: Chapter one\ntype: draft\ncustom: { nested: true }\nanchor:\n  preview: Chosen block\n  future: 42\n---\nA post-it.\n');
  await vi.waitFor(() => expect(store.rows.size).toBe(1), { timeout: 3500 });
  const row = [...store.rows.values()][0];
  expect(row.anchor).toMatchObject({ type: 'draft', unanchored: true, preview: 'Chosen block', note: 'A post-it.' });
  store.put(row.source, row.anchor!.id, { ...row.anchor!, name: 'Ready', type: 'check' });
  await store.flush();
  const file = (await markdown(store.dir)).find(f => f.startsWith('ready-'))!;
  expect(metadata(await fs.readFile(path.join(store.dir, file), 'utf8'))).toMatchObject({ custom: { nested: true }, anchor: { future: 42 }, type: 'check' });
  expect(await fs.readFile(path.join(store.dir, 'invalid.md'), 'utf8')).toBe(invalid);
  expect(api.log).toHaveBeenCalledWith(expect.stringContaining('Skipping invalid.md'));
  const damaged = '---\nfile: [';
  await write(file, damaged);
  store.put(row.source, row.anchor!.id);
  await store.flush();
  expect(await fs.readFile(path.join(store.dir, file), 'utf8')).toBe(damaged);
});

it('preserves both edits when independent windows change the same field', async () => {
  const first = project();
  await first.ready;
  const source = path.join(root, 'pricing.md');
  first.put(source, 'same', { ...mark('same'), name: 'Initial' });
  await first.flush();
  const second = project();
  await second.ready;
  first.put(source, 'same', { ...mark('same'), name: 'First window' });
  second.put(source, 'same', { ...mark('same'), name: 'Second window' });
  await Promise.all([first.flush(), second.flush()]);
  await Promise.all([first.refresh(), second.refresh()]);
  const names = await markdown(first.dir);
  expect(names).toHaveLength(2);
  expect(first.rows.get('same')?.anchor?.name).toEqual(second.rows.get('same')?.anchor?.name);
  expect([...first.rows.values()].map(row => row.anchor?.name).sort()).toEqual(['First window', 'Second window']);
  expect(api.log).toHaveBeenCalledWith(expect.stringContaining('saved as a separate annotation'));
});

it('recovers a window closed within the debounce interval without replacing later disk edits', async () => {
  // The suspended identity read simulates termination before the asynchronous shutdown flush finishes.
  const interrupted = new AnnotationProject(root, 'writing', base, vi.fn(), api.log, () => new Promise<string>(() => {}));
  await interrupted.ready;
  const source = path.join(root, 'page.md');
  interrupted.put(source, 'urgent', { ...mark('urgent'), name: 'Pending note' });
  interrupted.dispose();
  const projectDir = path.dirname(interrupted.dir);
  const journal = (await fs.readdir(projectDir)).find(name => name.startsWith('.pending-'))!;
  expect(journal).toBeTruthy();
  const saved = await fs.readFile(path.join(projectDir, journal), 'utf8');
  const reopened = project();
  await reopened.ready;
  await reopened.flush();
  expect(reopened.rows.get('urgent')?.anchor?.name).toBe('Pending note');
  expect(await fs.readdir(projectDir)).not.toContain(journal);
  reopened.put(source, 'urgent', { ...mark('urgent'), name: 'Newer edit' });
  await reopened.flush();
  await fs.writeFile(path.join(projectDir, journal), saved);
  const later = project();
  await later.ready;
  expect(later.rows.get('urgent')?.anchor?.name).toBe('Newer edit');
});

it('keeps invalid colliding files intact and saves unrelated annotations in the same batch', async () => {
  const store = project();
  await store.ready;
  const source = path.join(root, 'draft.md');
  store.put(source, 'one', { ...mark('one'), name: 'Occupied' });
  await store.flush();
  const old = store.rows.get('one')!.filename!;
  const occupied = old.replace('occupied-', 'renamed-');
  await fs.writeFile(occupied, 'leave me intact');
  store.put(source, 'one', { ...mark('one'), name: 'Renamed' });
  store.put(source, 'two', mark('two'));
  await expect(store.flush()).rejects.toThrow();
  expect(await fs.readFile(occupied, 'utf8')).toBe('leave me intact');
  expect(metadata(await fs.readFile(old, 'utf8')).name).toBe('Occupied');
  expect(store.rows.get('two')?.filename).toBeTruthy();
  await fs.unlink(occupied);
  await store.flush();
  expect(metadata(await fs.readFile(occupied, 'utf8')).name).toBe('Renamed');
});

it('isolates same-named projects and outside files, and migrates both mementos once', async () => {
  const other = path.join(temp, 'nest', 'writing');
  await fs.mkdir(other, { recursive: true });
  api.roots.push(other);
  const ctx = context();
  const outside = path.join(temp, 'outside.md');
  const source = path.join(root, 'page.md');
  await Promise.all([fs.writeFile(source, 'hello'), fs.writeFile(outside, 'hello')]);
  await ctx.workspaceState.update('mdEditor.bookmarks:' + uri(source), [mark('a')]);
  await ctx.globalState.update('mdEditor.bookmarks:' + uri(outside), [mark('b')]);
  const attach = createBookmarks(ctx, base, author);
  const first = attach(textDocument(source), vi.fn(), () => true);
  await first.start();
  expect(ctx.workspaceState.keys()).toEqual([]);
  expect(ctx.globalState.keys()).toEqual([]);
  const dirs = await fs.readdir(path.join(base, 'projects'));
  expect(dirs.filter(d => d.startsWith('writing-'))).toHaveLength(2);
  expect(dirs.filter(d => d.startsWith('_no-workspace-'))).toHaveLength(1);
  expect(sidebar.files().map(f => f.anchors.map(a => a.id))).toEqual([['a']]);
  await fs.unlink(source);
  await sidebar.refresh();
  expect(sidebar.files()[0].anchors.map(a => a.id)).toEqual(['a']);
  expect(await sidebar.sidecar(uri(source), 'a')).toBeDefined();
});

it('uses the deepest workspace root when a folder is added around an open source', async () => {
  const nested = path.join(root, 'chapters');
  await fs.mkdir(nested);
  const source = path.join(nested, 'chapter.md');
  await fs.writeFile(source, 'Chapter');
  const attach = createBookmarks(context(), base, author);
  const posts: HostMessage[] = [];
  const view = attach(textDocument(source), m => posts.push(m), () => true);
  await view.start();
  await view.receive({ type: 'bookmarkPut', anchor: mark('old') });
  await sidebar.refresh();
  api.roots.push(nested);
  api.rootsChanged();
  await vi.waitFor(() => expect(posts.at(-1)).toMatchObject({ type: 'bookmarksState', anchors: [] }));
  expect(sidebar.files()).toEqual([]);
  await view.receive({ type: 'bookmarkPut', anchor: mark('new') });
  await sidebar.refresh();
  expect(sidebar.files()[0].anchors.map(a => a.id)).toEqual(['new']);
  const parent = project();
  const child = project('chapters', nested);
  await Promise.all([parent.ready, child.ready]);
  expect([...parent.rows.keys()]).toEqual(['old']);
  expect([...child.rows.keys()]).toEqual(['new']);
});

it('shares edits across views, filters Quick Picks by name, and guards stale revision and source versions', async () => {
  const source = path.join(root, 'doc.md');
  await fs.writeFile(source, '# Draft');
  const attach = createBookmarks(context(), base, author);
  const posts: HostMessage[] = [];
  const document = textDocument(source);
  const first = attach(document, m => posts.push(m), () => true);
  const second = attach(document, m => posts.push(m), () => false);
  await Promise.all([first.start(), second.start()]);
  const initialPosts = posts.length;
  await second.command('comment');
  await first.command('comment');
  expect(posts.slice(initialPosts)).toEqual([{ type: 'bookmarkCommand', action: 'comment' }]);
  const a = { ...mark('first'), type: 'todo' as const, name: 'Fix pricing' };
  const b = { ...mark('second', 4), type: 'bookmark' as const };
  await first.receive({ type: 'annotationPut', revision: 0, anchor: a });
  await second.receive({ type: 'bookmarkPut', anchor: b });
  await first.receive({ type: 'annotationPut', revision: 1, anchor: { ...a, name: 'stale' } });
  await first.receive({ type: 'bookmarkRelocate', revision: 2, documentVersion: 7, anchors: [] });
  expect(posts.at(-1)).toMatchObject({ type: 'bookmarksState', revision: 2, anchors: [a, b] });
  await first.receive({ type: 'bookmarkRelocate', revision: 2, documentVersion: 8, anchors: [{ ...a, index: 3 }, { ...b, detached: true }] });
  expect(posts.slice(-2)).toEqual(Array(2).fill(expect.objectContaining({ revision: 3 })));
  const items = [{ ...a, path: 'Draft › Pricing' }];
  api.pick.mockImplementation((picks: { id: string }[]) => picks[0]);
  await first.receive({ type: 'bookmarkItems', items });
  expect(api.pick.mock.lastCall?.[0]).toEqual([{ id: a.id, label: a.name, description: 'Draft › Pricing · Preview first' }]);
  expect(posts.at(-1)).toEqual({ type: 'bookmarkJump', id: a.id });
  await first.receive({ type: 'annotationPut', revision: 3, anchor: { ...a, type: 'comment', name: '  ' } });
  await first.receive({ type: 'annotationReply', id: a.id, text: ' Thanks ' });
  expect(sidebar.files()[0].anchors[0]).toMatchObject({ name: undefined, replies: [{ author: 'Ada <ada@example.org>', text: 'Thanks', date: expect.any(String) }] });
  const sidecar = await sidebar.sidecar(uri(source), a.id);
  expect(metadata(await fs.readFile(sidecar!.fsPath, 'utf8'))).toMatchObject({ id: a.id, file: 'doc.md', type: 'comment' });
  expect(await sidebar.sidecar(uri(path.join(root, 'other.md')), a.id)).toBeUndefined();
  await second.command('clear');
  expect(sidebar.files()[0].anchors).toHaveLength(2);
  await first.command('clear');
  expect(sidebar.files()).toEqual([]);
  expect(bookmarkPicks([{ ...b, path: '' }])[0].label).toBe('Document');
  await sidebar.refresh();
});

it('restores a removed comment with its original authors, dates, and replies after deletion flushes', async () => {
  const source = path.join(root, 'review.md');
  await fs.writeFile(source, 'Review');
  const store = project();
  await store.ready;
  await fs.writeFile(path.join(store.dir, 'hand.md'), [
    '---', 'file: review.md', 'id: review', 'type: comment', 'author: Original author', 'created: 2020-03-04T12:00:00Z',
    'name: Review prices', '---', '', 'A question.', '', '### Reply · Original reviewer · 2021-01-02T03:04:05Z', '', 'First reply.',
  ].join('\n'));
  const attach = createBookmarks(context(), base, author);
  const view = attach(textDocument(source), vi.fn(), () => true);
  await view.start();
  const saved = sidebar.files()[0].anchors[0];
  await view.receive({ type: 'bookmarkRemove', id: saved.id });
  await sidebar.refresh();
  expect(await markdown(store.dir)).toEqual([]);
  await view.receive({ type: 'bookmarkPut', anchor: { ...saved, replies: [{ author: 'Forged', date: '', text: 'Forged' }] } });
  await sidebar.refresh();
  const raw = await fs.readFile(path.join(store.dir, (await markdown(store.dir))[0]), 'utf8');
  expect(metadata(raw)).toMatchObject({ author: 'Original author', updatedBy: await author(), created: '2020-03-04T12:00:00Z' });
  expect(raw).toContain('### Reply · Original reviewer · 2021-01-02T03:04:05Z');
  expect(raw).not.toContain('Forged');
});

it('stores every imported annotation and pages an extra annotation into the bounded editor overlay', async () => {
  const source = path.join(root, 'many.md');
  await fs.writeFile(source, 'Review');
  const store = project();
  const anchors = Array.from({ length: MAX_BOOKMARKS + 1 }, (_, index): BookmarkAnchor =>
    ({ ...mark('todo-' + index), type: 'todo', status: 'open' }));
  expect(await store.importTodo(anchors.map(anchor => ({ source, anchor })))).toEqual({ added: MAX_BOOKMARKS + 1, known: 0 });
  const posts: HostMessage[] = [];
  const view = createBookmarks(context(), base, author)(textDocument(source), m => posts.push(m), () => true);
  await view.start();
  expect(sidebar.files()[0].anchors).toHaveLength(MAX_BOOKMARKS + 1);
  const before = posts.filter(message => message.type === 'bookmarksState').at(-1);
  expect(before).toMatchObject({ type: 'bookmarksState', anchors: expect.any(Array) });
  if (before?.type !== 'bookmarksState') throw Error('Missing bookmark state');
  const extra = sidebar.files()[0].anchors.find(anchor => !before.anchors.some(visible => visible.id === anchor.id))!;
  await sidebar.open(uri(source), extra.id, 'jump');
  expect(posts.at(-2)).toMatchObject({ type: 'bookmarksState', anchors: expect.arrayContaining([extra]) });
  expect(posts.at(-1)).toEqual({ type: 'bookmarkJump', id: extra.id });
  if (posts.at(-2)?.type !== 'bookmarksState') throw Error('Missing bookmark state');
  expect(posts.at(-2)).toMatchObject({ anchors: { length: MAX_BOOKMARKS } });
});

it('bounds validated payloads and refuses duplicate bookmark IDs', () => {
  const change = { type: 'bookmarkRelocate', revision: 0, documentVersion: 1 };
  expect(isBookmarkMessage({ ...change, anchors: Array.from({ length: MAX_BOOKMARKS }, (_, i) => mark(String(i))) })).toBe(true);
  expect(isBookmarkMessage({ ...change, anchors: Array.from({ length: MAX_BOOKMARKS + 1 }, (_, i) => mark(String(i))) })).toBe(false);
  expect(isBookmarkMessage({ ...change, anchors: [mark('a'), mark('a')] })).toBe(false);
  expect(isBookmarkMessage({ type: 'annotationPut', revision: 0, anchor: { ...mark('bad'), name: 'a'.repeat(61) } })).toBe(false);
  expect(isBookmarkMessage({ type: 'annotationReply', id: 'ok', text: '   ' })).toBe(false);
  expect(isBookmarkMessage({ type: 'annotationPut', revision: 1, anchor: mark('legacy') })).toBe(false);
});

it('registers editor commands and scopes physical shortcuts without collisions', () => {
  for (const [command] of BOOKMARK_COMMANDS) expect(manifest.contributes.commands).toContainEqual(expect.objectContaining({ command, category: 'netmedia.md' }));
  const when = 'activeCustomEditorId == mdEditor.word && !inputFocus';
  for (const [command, key, mac] of [
    ['toggleBookmark', 'ctrl+alt+k', 'cmd+alt+k'], ['addAnnotation', 'ctrl+shift+alt+k', 'cmd+shift+alt+k'],
    ['nextBookmark', 'ctrl+alt+l', 'cmd+alt+l'], ['previousBookmark', 'ctrl+alt+j', 'cmd+alt+j'],
    ['addComment', 'ctrl+alt+m', 'cmd+alt+m'],
  ]) {
    const matches = manifest.contributes.keybindings.filter(k => k.when.includes('activeCustomEditorId == mdEditor.word') &&
      (k.key === key || ('mac' in k && k.mac === mac)));
    expect(matches).toEqual([{ command: 'mdEditor.' + command, key, mac, when }]);
  }
  expect(BOOKMARK_COMMANDS).toContainEqual(['mdEditor.addComment', 'comment']);
  expect(manifest.contributes.menus.commandPalette).toContainEqual({
    command: 'mdEditor.addComment', when: 'activeCustomEditorId == mdEditor.word',
  });
});
