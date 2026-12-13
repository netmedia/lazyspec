// @vitest-environment node
// Bookmark storage, commands and host message validation.
import type { ExtensionContext, Memento, TextDocument, Uri } from 'vscode';
import { expect, it, vi } from 'vitest';
import manifest from '../../package.json';
import { MAX_BOOKMARKS, type BookmarkAnchor, type HostMessage } from '../protocol';
import { BOOKMARK_COMMANDS, bookmarkPicks, bookmarkStorage, createBookmarks, isBookmarkMessage } from './bookmarks';

const api = vi.hoisted(() => ({ delete: vi.fn(), watchDelete: vi.fn(), pick: vi.fn(), status: vi.fn() }));
vi.mock('vscode', () => ({
  Uri: { parse: (value: string) => uri(new URL(value).pathname), joinPath: () => uri('/outside') },
  RelativePattern: class {},
  workspace: {
    getWorkspaceFolder: (file: Uri) => file.path.startsWith('/workspace/') ? {} : undefined,
    createFileSystemWatcher: () => ({ onDidDelete: api.watchDelete, dispose: vi.fn() }),
    onDidDeleteFiles: api.delete,
  },
  window: { showQuickPick: api.pick, setStatusBarMessage: api.status },
}));

function uri(path: string): Uri {
  return { path, scheme: 'file', authority: '', toString: () => `file://${path}` } as Uri;
}

function memento() {
  const values = new Map<string, unknown>();
  const get: Memento['get'] = <T>(key: string, fallback?: T) => (values.get(key) as T | undefined) ?? fallback as T;
  return { get, keys: () => [...values.keys()], async update(key: string, value: unknown) {
    if (value === undefined) values.delete(key);
    else values.set(key, structuredClone(value));
  }, setKeysForSync: vi.fn() };
}

function context() {
  return { workspaceState: memento(), globalState: memento(), subscriptions: [] } as unknown as ExtensionContext;
}

const mark = (id: string, index = 1): BookmarkAnchor => ({
  id, index, offset: 0, preview: `Preview ${id}`, fingerprint: { block: 11, before: 12, after: 13 },
});

it('stores by URI, reopens from workspace or global state, and forgets deleted files or folders', async () => {
  const ctx = context();
  const inside = (file: Uri) => file.path.startsWith('/workspace/');
  const store = bookmarkStorage(ctx, inside);
  const a = uri('/workspace/doc.md'), b = uri('/workspace/drafts/doc.md'), c = uri('/outside/doc.md');
  await Promise.all([store.save(a, [mark('a')]), store.save(b, [mark('b')]), store.save(c, [mark('c')])]);
  expect(ctx.workspaceState.keys()).toHaveLength(2);
  expect(ctx.globalState.keys()).toHaveLength(1);
  const reopened = bookmarkStorage(ctx, inside);
  expect(reopened.load(a)).toEqual([mark('a')]);
  expect(reopened.load(b)).toEqual([mark('b')]);
  expect(reopened.load(c)).toEqual([mark('c')]);
  await reopened.forgetDeleted(uri('/workspace/drafts'));
  expect(reopened.load(b)).toEqual([]);
  expect(reopened.load(a)).toEqual([mark('a')]);
  expect(reopened.load(c)).toEqual([mark('c')]);
});

it('shares mutations across split views and rejects relocation based on an older state or document', async () => {
  const ctx = context();
  const document = { uri: uri('/workspace/doc.md'), version: 8 } as TextDocument;
  const attach = createBookmarks(ctx);
  const posts: HostMessage[] = [];
  const first = attach(document, message => posts.push(message), () => true);
  const second = attach(document, message => posts.push(message), () => false);
  first.start();
  second.start();
  await Promise.all([first.receive({ type: 'bookmarkPut', anchor: mark('a') }), second.receive({ type: 'bookmarkPut', anchor: mark('b') })]);
  await first.receive({ type: 'bookmarkRelocate', revision: 1, documentVersion: 8, anchors: [] });
  await first.receive({ type: 'bookmarkRelocate', revision: 2, documentVersion: 7, anchors: [] });
  expect(posts.at(-1)).toMatchObject({ type: 'bookmarksState', revision: 2, anchors: [mark('a'), mark('b')] });
  await first.receive({ type: 'bookmarkRelocate', revision: 2, documentVersion: 8, anchors: [mark('a', 3), mark('b', 5)] });
  expect(posts.slice(-2)).toEqual(Array(2).fill({ type: 'bookmarksState', revision: 3, anchors: [mark('a', 3), mark('b', 5)] }));
  expect(bookmarkStorage(ctx, () => true).load(document.uri)).toEqual([mark('a', 3), mark('b', 5)]);
  await second.command('clear');
  expect(posts.at(-1)).toMatchObject({ revision: 3 });
  await first.command('clear');
  expect(bookmarkStorage(ctx, () => true).load(document.uri)).toEqual([]);
});

it('presents the Quick Pick in document order and routes the chosen bookmark back to its editor', async () => {
  const last = { id: 'later', index: 20, offset: 0, preview: 'Later', path: 'Parent › Child' };
  const first = { id: 'first', index: 2, offset: 0, preview: 'Earlier', path: '' };
  expect(bookmarkPicks([last, first])).toEqual([
    { id: 'first', label: 'Document', description: 'Earlier' },
    { id: 'later', label: 'Parent › Child', description: 'Later' },
  ]);
  const posts: HostMessage[] = [];
  const view = createBookmarks(context())({ uri: uri('/workspace/doc.md'), version: 1 } as TextDocument, message => posts.push(message), () => true);
  view.start();
  await view.receive({ type: 'bookmarkPut', anchor: mark('later', 20) });
  await view.receive({ type: 'bookmarkPut', anchor: mark('first', 2) });
  api.pick.mockImplementation((picks: { id: string }[]) => picks[0]);
  await view.command('list');
  expect(posts.at(-1)).toEqual({ type: 'bookmarkCommand', action: 'list' });
  await view.receive({ type: 'bookmarkItems', items: [last, first] });
  expect(api.pick.mock.lastCall?.[0]).toEqual(bookmarkPicks([last, first]));
  expect(posts.at(-1)).toEqual({ type: 'bookmarkJump', id: 'first' });
});

it('bounds validated payloads and refuses duplicate bookmark IDs', () => {
  const change = { type: 'bookmarkRelocate', revision: 0, documentVersion: 1 };
  expect(isBookmarkMessage({ ...change, anchors: Array.from({ length: MAX_BOOKMARKS }, (_, i) => mark(String(i))) })).toBe(true);
  expect(isBookmarkMessage({ ...change, anchors: Array.from({ length: MAX_BOOKMARKS + 1 }, (_, i) => mark(String(i))) })).toBe(false);
  expect(isBookmarkMessage({ ...change, anchors: [mark('a'), mark('a')] })).toBe(false);
  expect(isBookmarkMessage({ type: 'bookmarkPut', anchor: { ...mark('bad'), offset: -1 } })).toBe(false);
});

it('scopes every palette entry and shortcut to the Visual Markdown custom editor', () => {
  const when = 'activeCustomEditorId == mdEditor.word';
  for (const [command] of BOOKMARK_COMMANDS) {
    expect(manifest.contributes.commands).toContainEqual(expect.objectContaining({ command, category: 'netmedia.md' }));
    expect(manifest.contributes.menus.commandPalette).toContainEqual({ command, when });
  }
  expect(manifest.contributes.keybindings.filter(entry => BOOKMARK_COMMANDS.some(([id]) => id === entry.command))).toEqual([
    { command: 'mdEditor.toggleBookmark', key: 'ctrl+alt+k', mac: 'cmd+alt+k', when: when + ' && !inputFocus' },
    { command: 'mdEditor.nextBookmark', key: 'ctrl+alt+l', mac: 'cmd+alt+[Semicolon]', when: when + ' && !inputFocus' },
    { command: 'mdEditor.previousBookmark', key: 'ctrl+alt+j', mac: 'cmd+alt+j', when: when + ' && !inputFocus' },
  ]);
});
