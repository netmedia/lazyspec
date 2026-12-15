// Isolated annotation project, sidecar helpers and VS Code mocks for host tests.
import type { ExtensionContext, Memento, TextDocument, Uri } from 'vscode';
import { afterEach, beforeEach, vi } from 'vitest';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import type { BookmarkAnchor } from '../protocol';
import { AnnotationProject } from './bookmarks';
import type { AnnotationViewApi } from './bookmarksView';

const api = vi.hoisted(() => ({ roots: [] as string[], nativeDocuments: [] as TextDocument[], commands: new Map<string, (...args: unknown[]) => Promise<void>>(), pick: vi.fn(), log: vi.fn(), rootsChanged: vi.fn(), renamed: vi.fn(), opened: vi.fn(), setup: vi.fn(), open: vi.fn(), document: vi.fn(), apply: vi.fn(), content: vi.fn(), info: vi.fn(), warning: vi.fn(), changed: vi.fn() }));
export { api };
vi.mock('./bookmarksView', async importOriginal => ({
  ...await importOriginal<typeof import('./bookmarksView')>(),
  setupAnnotationsView: api.setup,
}));
vi.mock('./bookmarksCommands', () => ({ setupAnnotationCommands: () => vi.fn() }));
vi.mock('vscode', () => ({
  FileType: { File: 1, Directory: 2 },
  Uri: { joinPath: (base: Uri, ...parts: string[]) => uri(path.join(base.fsPath, ...parts)), parse: (value: string) => uri(fileURLToPath(value)), file: (value: string) => uri(value) },
  EndOfLine: { LF: 1, CRLF: 2 },
  WorkspaceEdit: class { edits: { range: { from: number; to: number }; text: string }[] = [];
    replace(_uri: Uri, range: { from: number; to: number }, text: string) { this.edits.push({ range, text }); } },
  Range: class { constructor(readonly from: number, readonly to: number) {} },
  workspace: {
    get textDocuments() { return api.nativeDocuments; },
    decode: (bytes: Uint8Array) => new TextDecoder().decode(bytes),
    fs: { stat: async (target: Uri) => {
      const stat = await fs.stat(target.fsPath);
      return { type: stat.isFile() ? 1 : 2, size: stat.size, mtime: stat.mtimeMs, ctime: stat.ctimeMs };
    }, readFile: (target: Uri) => fs.readFile(target.fsPath), readDirectory: async (target: Uri) =>
      (await fs.readdir(target.fsPath, { withFileTypes: true })).map(entry => [entry.name, entry.isDirectory() ? 2 : 1]) },
    onDidRenameFiles: (cb: () => void) => { api.renamed.mockImplementation(cb); return { dispose() {} }; },
    onDidOpenTextDocument: (cb: () => void) => { api.opened.mockImplementation(cb); return { dispose() {} }; },
    openTextDocument: api.document,
    registerTextDocumentContentProvider: (_scheme: string, provider: { provideTextDocumentContent: (uri: Uri) => string }) => {
      api.content.mockImplementation(provider.provideTextDocumentContent);
      return { dispose() {} };
    },
    applyEdit: api.apply,
    onDidChangeTextDocument: (cb: () => void) => { api.changed.mockImplementation(cb); return { dispose() {} }; },
    get workspaceFolders() { return api.roots.map(r => ({ uri: uri(r), name: path.basename(r) })); },
    getWorkspaceFolder: (file: Uri) => {
      const root = api.roots.filter(r => file.fsPath.startsWith(r + path.sep)).sort((a, b) => b.length - a.length)[0];
      return root && { uri: uri(root), name: path.basename(root) };
    },
    onDidChangeWorkspaceFolders: (cb: () => void) => { api.rootsChanged.mockImplementation(cb); return { dispose() {} }; }, onDidDeleteFiles: () => ({ dispose() {} }),
  },
  window: { showQuickPick: api.pick, showInformationMessage: api.info, showWarningMessage: api.warning, setStatusBarMessage: vi.fn(), createOutputChannel: () => ({ appendLine: api.log, dispose() {} }) },
  commands: { executeCommand: api.open, registerCommand: (key: string, command: (...args: unknown[]) => Promise<void>) => {
    api.commands.set(key, command);
    return { dispose() { api.commands.delete(key); } };
  } },
}));

export let temp: string, root: string, base: string, sidebar: AnnotationViewApi;
export const cleanup: Array<() => void> = [];
beforeEach(async () => {
  temp = await fs.mkdtemp(path.join(tmpdir(), 'md-annotation-'));
  base = path.join(temp, 'home', '.netmedia.md');
  root = path.join(temp, 'writing');
  api.roots = [root];
  api.nativeDocuments = [];
  await fs.mkdir(root);
  vi.clearAllMocks();
  api.info.mockReset();
  api.warning.mockReset();
  api.setup.mockImplementation((_ctx, value) => { sidebar = value; return { changed: vi.fn() }; });
});
afterEach(async () => {
  for (const fn of cleanup.splice(0)) fn();
  await fs.rm(temp, { recursive: true, force: true });
});

export function uri(filename: string): Uri {
  return { with: ({ scheme, query }: { scheme: string; query: string }) => ({ toString: () => scheme + filename + query }), path: decodeURIComponent(pathToFileURL(filename).pathname), fsPath: filename, scheme: 'file', authority: pathToFileURL(filename).host, toString: () => pathToFileURL(filename).toString() } as Uri;
}
function memento() {
  const values = new Map<string, unknown>();
  const get: Memento['get'] = <T>(key: string, fallback?: T) => (values.get(key) as T | undefined) ?? fallback as T;
  return { get, keys: () => [...values.keys()], async update(key: string, value: unknown) {
    if (value === undefined) values.delete(key);
    else values.set(key, structuredClone(value));
  }, setKeysForSync: vi.fn() };
}
export function context() {
  const ctx = { workspaceState: memento(), globalState: memento(), subscriptions: [] } as unknown as ExtensionContext;
  cleanup.push(() => ctx.subscriptions.forEach(s => s.dispose()));
  return ctx;
}
export function project(name: string | undefined = 'writing', directory = root) {
  const store = new AnnotationProject(directory, name, base, vi.fn(), api.log, async () => 'Ada <ada@example.org>');
  cleanup.push(() => store.dispose());
  return store;
}
export const mark = (id: string, index = 1): BookmarkAnchor => ({
  id, index, offset: 0, preview: `Preview ${id}`, fingerprint: { block: 11, before: 12, after: 13 },
});
export const textDocument = (filename: string, text = '') => ({ uri: uri(filename), version: 8, getText: () => text } as TextDocument);
export const author = async () => 'Ada <ada@example.org>';
export const markdown = async (dir: string) => (await fs.readdir(dir)).filter(f => f.endsWith('.md'));
export function metadata(raw: string) { return load(raw.split(/^---\s*$/m)[1]) as Record<string, unknown>; }
