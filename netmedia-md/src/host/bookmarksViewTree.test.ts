// @vitest-environment node
// Annotations folder structure, sorting, compaction and row identity.
import type { Uri } from 'vscode';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BookmarkAnchor } from '../protocol';
import { AnnotationsTree, type AnnotationViewApi } from './bookmarksView';

const mocks = vi.hoisted(() => ({ config: vi.fn() }));
let workspaceFolders: { name: string; uri: Uri }[];
const file = (path: string) => ({ path, toString: () => 'file://' + path }) as Uri;
const rootPrefix = (root: Uri) => root.path.replace(/\/$/, '') + '/';
const workspaceFolder = (uri: Uri) => workspaceFolders.find(root => uri.path.startsWith(rootPrefix(root.uri)));
vi.mock('vscode', () => ({
  EventEmitter: class { event = vi.fn(); fire = vi.fn(); },
  TreeItem: class { constructor(public label: string, public collapsibleState: number) {} },
  ThemeIcon: class { constructor(public id: string, public color?: unknown) {} },
  ThemeColor: class { constructor(public id: string) {} },
  Uri: { joinPath: (root: Uri, part: string) => file(rootPrefix(root) + part) },
  FileType: { File: 1 }, TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  workspace: {
    asRelativePath: (uri: Uri, includeWorkspaceFolder: boolean) => {
      const root = workspaceFolder(uri);
      return root ? (includeWorkspaceFolder ? root.name + '/' : '') + uri.path.slice(rootPrefix(root.uri).length) : uri.path;
    },
    fs: { stat: async () => ({ type: 1, size: 20 }) },
    get workspaceFolders() { return workspaceFolders; },
    getWorkspaceFolder: (uri: Uri) => workspaceFolder(uri),
    getConfiguration: () => ({ get: mocks.config }),
  },
}));

const anchor = (id: string, index: number, extra: Partial<BookmarkAnchor> = {}): BookmarkAnchor =>
  ({ id, index, type: 'bookmark', preview: 'A preview', offset: 0, fingerprint: { block: 1, before: null, after: null }, ...extra });
function fixture() {
  const api: AnnotationViewApi = {
    files: () => [], open: vi.fn(), sidecar: vi.fn(), remove: vi.fn(), reviewSuggestion: vi.fn(),
    setStatus: vi.fn(), refresh: vi.fn(), showResolved: vi.fn(),
  };
  return { tree: new AnnotationsTree(api), api };
}

beforeEach(() => {
  workspaceFolders = [{ name: 'workspace', uri: file('/') }];
  mocks.config.mockImplementation((_key, fallback) => fallback);
});

it('nests and sorts folders and files, and counts and sorts the visible annotations', async () => {
  const { tree, api } = fixture();
  tree.byFile = true;
  const many = Array.from({ length: 10 }, (_, i) => anchor(String(i), i));
  api.files = () => [
    { uri: file('/docs/Part10/page.md'), anchors: many },
    { uri: file('/docs/part2/Note10.md'), anchors: [anchor('end', 2)] },
    { uri: file('/docs/part2/note2.md'), anchors: [
      anchor('end', 2), anchor('second', 1, { offset: 4 }), anchor('first', 1), anchor('hidden', 0, { status: 'resolved' }),
    ] },
    { uri: file('/docs/A.md'), anchors: [anchor('a', 0)] },
  ];
  const [docs] = await tree.getChildren();
  expect(tree.getTreeItem(docs)).toMatchObject({ label: 'docs', description: '15', collapsibleState: 2 });
  const children = await tree.getChildren(docs);
  expect(children.map(row => tree.getTreeItem(row))).toMatchObject([
    { label: 'part2', description: '4', collapsibleState: 2 },
    { label: 'Part10', description: '10', collapsibleState: 1 },
    { label: 'A.md' },
  ]);
  const files = await tree.getChildren(children[0]);
  expect(files.map(row => tree.getTreeItem(row).label)).toEqual(['note2.md', 'Note10.md']);
  expect((await tree.getChildren(files[0])).map(row => row.kind === 'annotation' && row.anchor.id)).toEqual(['first', 'second', 'end']);
});

it('compacts single-child folders and keeps row ids stable when refreshed or un-compacted', async () => {
  const { tree, api } = fixture();
  api.files = () => [{ uri: file('/docs/specs/api/guide.md'), anchors: [anchor('a', 0)] }];
  const branch = async () => {
    const [type] = await tree.getChildren();
    const [folder] = await tree.getChildren(type);
    const [guide] = await tree.getChildren(folder);
    return { folder, ids: [type, folder, guide, ...await tree.getChildren(guide)].map(row => tree.getTreeItem(row).id) };
  };
  const compact = await branch();
  expect(tree.getTreeItem(compact.folder)).toMatchObject({ label: 'docs/specs/api', resourceUri: { path: '/docs/specs/api' } });
  tree.changed();
  expect((await branch()).ids).toEqual(compact.ids);
  mocks.config.mockReturnValue(false);
  tree.changed(false);
  const expanded = await branch();
  expect(tree.getTreeItem(expanded.folder)).toMatchObject({ label: 'docs', id: compact.ids[1] });
  const [specs] = await tree.getChildren(expanded.folder);
  expect(tree.getTreeItem(specs).label).toBe('specs');
});

it('places named multi-root workspace folders above identical relative paths', async () => {
  workspaceFolders = [{ name: 'Root10', uri: file('/first') }, { name: 'root2', uri: file('/second') }];
  const { tree, api } = fixture();
  api.files = () => workspaceFolders.map(root => ({ uri: file(root.uri.path + '/docs/specs/a.md'), anchors: [anchor('a', 0)] }));
  const [type] = await tree.getChildren();
  const roots = await tree.getChildren(type);
  expect(roots.map(row => tree.getTreeItem(row))).toMatchObject([
    { label: 'root2', description: '1', collapsibleState: 2 },
    { label: 'Root10', description: '1', collapsibleState: 2 },
  ]);
  const [[second], [first]] = await Promise.all(roots.map(root => tree.getChildren(root)));
  expect(tree.getTreeItem(second).label).toBe('docs/specs');
  expect(tree.getTreeItem(second).id).not.toBe(tree.getTreeItem(first).id);
  const [guide] = await tree.getChildren(second);
  expect(tree.getTreeItem(guide).tooltip).toBe('root2/docs/specs/a.md');
});
