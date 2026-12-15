// @vitest-environment node
// Annotations contributions, badge, grouping, filters and row command routing.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ExtensionContext, Uri, ViewBadge } from 'vscode';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import manifest from '../../package.json';
import type { BookmarkAnchor } from '../protocol';
import { AnnotationsTree, setupAnnotationsView, type AnnotationViewApi } from './bookmarksView';

const mocks = vi.hoisted(() => ({
  commands: new Map<string, (row?: unknown) => unknown>(), picker: vi.fn(), info: vi.fn(), ready: vi.fn(),
  watchCreate: vi.fn(), watchChange: vi.fn(), watchDelete: vi.fn(), configChange: vi.fn(), config: vi.fn(), fire: vi.fn(),
  execute: vi.fn(), createView: vi.fn(), stat: vi.fn(), ext: vi.fn(),
}));
function sub() { return { dispose() {} }; }
vi.mock('./trust', () => ({ scopedTarget: async () => true }));
vi.mock('vscode', () => ({
  EventEmitter: class { event = vi.fn(); fire = mocks.fire; dispose = vi.fn(); },
  TreeItem: class { constructor(public label: string, public collapsibleState: number) {} },
  ThemeIcon: class {
    static File = { id: 'file' }; static Folder = { id: 'folder' };
    constructor(public id: string, public color?: unknown) {}
  },
  ThemeColor: class { constructor(public id: string) {} },
  RelativePattern: class {}, Uri: { joinPath: (root: Uri, part: string) => file(new URL(part, 'file://' + root.path.replace(/\/$/, '') + '/').pathname) },
  FileType: { File: 1, Directory: 2 }, TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
  commands: {
    registerCommand(id: string, handler: (row?: unknown) => unknown) { mocks.commands.set(id, handler); return sub(); },
    executeCommand: mocks.execute,
  },
  window: { createTreeView: mocks.createView, showQuickPick: mocks.picker, showInformationMessage: mocks.info },
  workspace: {
    asRelativePath: (uri: Uri) => uri.path.slice(1), fs: { stat: mocks.stat },
    get workspaceFolders() { return [{ name: 'workspace', uri: file('/') }]; },
    isTrusted: true, getConfiguration: () => ({ get: mocks.config }),
    textDocuments: [], getWorkspaceFolder: (uri: Uri) => uri.path.startsWith('/outside/') ? undefined : { name: 'workspace', uri: file('/') },
    onDidChangeConfiguration: mocks.configChange,
    createFileSystemWatcher: () => ({ ...sub(), onDidDelete: mocks.watchDelete, onDidCreate: mocks.watchCreate, onDidChange: mocks.watchChange }),
  },
  extensions: { getExtension: mocks.ext, onDidChange: sub },
}));

const file = (path: string) => ({ path, toString: () => 'file://' + path }) as Uri;
const a = file('/manual/first.md'), b = file('/manual/second.md');
const anchor = (id: string, index: number, extra: Partial<BookmarkAnchor> = {}): BookmarkAnchor =>
  ({ id, index, type: 'bookmark', preview: 'A preview', offset: 0, fingerprint: { block: 1, before: null, after: null }, ...extra });
function fixture(): AnnotationViewApi {
  return {
    files: () => [
      { uri: a, anchors: [
        anchor('c2', 4, { type: 'comment', status: 'resolved', note: 'Done' }),
        anchor('c1', 1, { type: 'comment', name: 'Fix pricing', note: 'Match invoice', section: 'Commerce › Pricing' }),
        anchor('b', 0),
      ] },
      { uri: b, anchors: [anchor('c3', 2, { type: 'comment', detached: true })] },
    ],
    open: vi.fn(), sidecar: vi.fn(), remove: vi.fn(), reviewSuggestion: vi.fn(), setStatus: vi.fn(), refresh: vi.fn(), showResolved: vi.fn(),
  };
}

const contexts: ExtensionContext[] = [];
const trigger = (name: string, row?: unknown) => mocks.commands.get('mdEditor.annotations.' + name)!(row);
function mounted(visible = false) {
  const view = { visible, badge: undefined as ViewBadge | undefined, onDidChangeVisibility: sub, dispose() {} };
  mocks.createView.mockReturnValue(view);
  const api = fixture();
  const context = { subscriptions: [] } as unknown as ExtensionContext;
  contexts.push(context);
  const handle = setupAnnotationsView(context, api, mocks.ready);
  const options = mocks.createView.mock.lastCall?.[1] as { treeDataProvider: AnnotationsTree; showCollapseAll: boolean };
  return { view, tree: options.treeDataProvider, options, handle, api };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.picker.mockReset();
  mocks.commands.clear();
  mocks.config.mockImplementation((_key, fallback) => fallback);
  mocks.configChange.mockImplementation(sub);
  mocks.watchChange.mockImplementation(sub);
  mocks.watchDelete.mockImplementation(sub);
  mocks.watchCreate.mockImplementation(sub);
  mocks.stat.mockImplementation(async (uri: Uri) => {
    if (uri.path.endsWith('missing.md')) throw Object.assign(Error(), { code: 'FileNotFound' });
    return { type: 1, size: 20 };
  });
});

afterEach(() => {
  for (const context of contexts.splice(0)) context.subscriptions.forEach(s => s.dispose());
  vi.useRealTimers();
});

it('groups by type, folder and file, with counts, tooltips and theme icons', async () => {
  const { tree, options } = mounted();
  expect(options.showCollapseAll).toBe(true);
  const branches = await tree.getChildren();
  expect(branches.map(row => tree.getTreeItem(row).label)).toEqual(['Bookmarks', 'Comments']);
  expect(tree.getTreeItem(branches[1])).toMatchObject({ description: '2', collapsibleState: 2 });
  const [folder] = await tree.getChildren(branches[1]);
  expect(tree.getTreeItem(folder)).toMatchObject({
    label: 'manual', description: '2', collapsibleState: 2, resourceUri: { path: '/manual' }, iconPath: { id: 'folder' },
  });
  const files = await tree.getChildren(folder);
  expect(files.map(row => tree.getTreeItem(row).label)).toEqual(['first.md', 'second.md']);
  expect(tree.getTreeItem(files[0])).toMatchObject({
    description: '1', tooltip: 'manual/first.md', resourceUri: a, iconPath: { id: 'file' },
    contextValue: 'annotationFile',
  });
  const [comment] = await tree.getChildren(files[0]);
  expect(tree.getTreeItem(comment)).toMatchObject({
    label: 'Fix pricing', description: 'Commerce › Pricing', tooltip: expect.stringContaining('Match invoice'),
    contextValue: 'annotation.open', iconPath: { id: 'comment', color: { id: 'charts.yellow' } },
  });
  const [detached] = await tree.getChildren(files[1]);
  expect(tree.getTreeItem(detached)).toMatchObject({
    label: 'A preview', description: 'Detached', contextValue: 'annotation.open.detached',
    iconPath: { color: { id: 'disabledForeground' } },
  });
  expect(tree.getTreeItem(detached).command).toBeUndefined();
});

it('refreshes the tree when the compact folders setting changes', () => {
  mounted();
  const listener = mocks.configChange.mock.lastCall?.[0];
  expect(listener).toBeTypeOf('function');
  listener?.({ affectsConfiguration: () => false });
  expect(mocks.fire).not.toHaveBeenCalled();
  listener?.({ affectsConfiguration: (key: string) => key === 'explorer.compactFolders' });
  expect(mocks.fire).toHaveBeenCalledOnce();
});

it('contributes the stable Annotations view in its Activity Bar container', () => {
  const { viewsContainers, views, viewsWelcome } = manifest.contributes;
  expect(viewsContainers.activitybar).toContainEqual({ id: 'netmediaMd', title: 'netmedia.md', icon: 'icons/annotations.svg' });
  expect(views).toEqual({ netmediaMd: [{ id: 'mdEditor.annotations', name: 'Annotations', icon: 'icons/annotations.svg' }] });
  expect(existsSync(resolve(import.meta.dirname, '../../', views.netmediaMd[0].icon))).toBe(true);
  expect(viewsWelcome[0]).toMatchObject({ view: 'mdEditor.annotations', contents: expect.stringMatching(/⌥⌘K.*⌥⇧⌘K.*⌘\./) });
});

it('updates the workspace badge while hidden and clears it when no open annotations remain', async () => {
  const { api, handle, view } = mounted();
  const files = api.files();
  api.files = () => [...files, {
    uri: a, anchors: [
      anchor('open', 0, { type: 'suggestion', status: 'open' }),
      anchor('applied', 1, { type: 'suggestion', status: 'applied' }),
      anchor('discarded', 2, { type: 'suggestion', status: 'discarded' }),
    ],
  }, { uri: file('/outside/unrelated.md'), anchors: [anchor('outside', 0)] }];
  await vi.waitFor(() => expect(view.badge).toEqual({ value: 4, tooltip: '4 open annotations' }));

  api.files = () => [{ uri: a, anchors: [anchor('open', 0, { type: 'comment', status: 'resolved' })] }];
  handle.changed();
  await vi.waitFor(() => expect(view.badge).toBeUndefined());
});

it('shows item actions for the matching contexts', () => {
  const { menus, commands } = manifest.contributes;
  const items = menus['view/item/context'];
  const actions = (context: string, inline: boolean) => items.filter(item => {
    const pattern = /^view == mdEditor\.annotations && viewItem =~ \/(.+)\/$/.exec(item.when);
    return pattern && new RegExp(pattern[1]).test(context) && item.group.startsWith('inline@') === inline;
  }).sort((a, b) => a.group.replace(/^navigation/, '0_navigation').localeCompare(b.group.replace(/^navigation/, '0_navigation')))
    .map(item => item.command.split('.').at(-1));
  for (const [context, expected] of Object.entries({
    annotation: ['open', 'remove'],
    'annotation.open': ['open', 'resolve', 'remove'],
    'annotation.resolved': ['open', 'reopen', 'remove'],
    'annotation.detached': ['remove'],
    'annotation.open.detached': ['resolve', 'remove'],
    'annotation.resolved.detached': ['reopen', 'remove'],
    'suggestion.open': ['previewSuggestion', 'applySuggestion', 'discardSuggestion'],
    'suggestion.stale': ['previewSuggestion', 'applySuggestion'],
    'suggestion.applied': ['revealFile'],
    'suggestion.discarded': [],
    '': [],
  })) expect(actions(context, true), context).toEqual(expected);
  expect(actions('annotation', false)).toEqual(['open', 'rename', 'setType', 'revealFile', 'remove']);
  expect(actions('annotation.resolved.detached', false)).toEqual(['rename', 'setType', 'reattach', 'reopen', 'revealFile', 'remove']);
  const suggestionMenu = ['openSuggestion', 'previewSuggestion', 'editSuggestion', 'applySuggestion', 'revealFile', 'discardSuggestion'];
  expect(actions('suggestion.open', false)).toEqual(suggestionMenu);
  expect(actions('suggestion.stale', false)).toEqual(suggestionMenu);
  expect(actions('suggestion.applied', false)).toEqual(['revealFile']);
  expect(actions('', false)).toEqual([]);
  for (const [name, title, icon] of [
    ['open', 'Go to Annotation', 'go-to-file'], ['resolve', 'Resolve Annotation', 'check'],
    ['reopen', 'Reopen Annotation', 'debug-restart'], ['remove', 'Remove Annotation', 'trash'],
    ['previewSuggestion', 'Preview Suggestion', 'diff'], ['applySuggestion', 'Apply Suggestion', 'check'],
    ['discardSuggestion', 'Discard Suggestion', 'close'], ['revealFile', 'Open Annotation File', 'go-to-file'],
  ]) expect(commands).toContainEqual({ command: 'mdEditor.annotations.' + name, title, category: 'netmedia.md', icon: '$(' + icon + ')' });
  const cleanup = 'mdEditor.annotations.removeLost', fileCleanup = 'mdEditor.annotations.removeLostInFile';
  expect(commands).toContainEqual({ command: cleanup, title: 'Remove Lost Annotations…', category: 'netmedia.md' });
  expect(commands).toContainEqual({ command: fileCleanup, title: 'Remove Lost Annotations in File…', category: 'netmedia.md' });
  expect(items).toContainEqual({ command: fileCleanup, when: 'view == mdEditor.annotations && viewItem == annotationFile', group: 'cleanup' });
  const hidden = menus.commandPalette.filter(item => item.command.startsWith('mdEditor.annotations.') && item.when === 'false');
  expect(hidden.map(item => item.command)).toEqual([fileCleanup, ...menus['view/title'].slice(2, -1).map(item => item.command)]);
  expect(menus['view/title'].map(item => item.command.split('.').at(-1))).toEqual(
    ['search', 'report', 'groupByFile', 'groupByType', 'filter', 'showResolved', 'hideResolved', 'showApplied', 'hideApplied', 'refresh', 'removeLost']);
  expect(menus['explorer/context']).toEqual([expect.objectContaining({ command: 'mdEditor.annotations.report' })]);
  mounted();
  for (const { command } of [...items, ...menus['view/title']]) {
    expect(commands.some(entry => entry.command === command)).toBe(true);
    if (!['mdEditor.annotations.search', 'mdEditor.annotations.report', cleanup, fileCleanup].includes(command)) {
      expect(mocks.commands.has(command)).toBe(true);
    }
  }
});

it('keeps the annotation and quote visible through deletion, refresh and recreation', async () => {
  const { tree, api, handle } = mounted();
  const saved = anchor('c1', 1, { type: 'comment', name: 'Fix pricing', preview: 'The whole paragraph',
    quote: { type: 'TextQuoteSelector', exact: 'the old price', prefix: '', suffix: '' } });
  api.files = () => [{ uri: a, anchors: [saved] }];
  const projectFile = vi.fn(async () => { throw Error('could not read'); });
  api.projectFile = projectFile;
  handle.changed();
  const items = async () => {
    const [branch] = await tree.getChildren();
    const [folder] = await tree.getChildren(branch);
    const [file] = await tree.getChildren(folder);
    const [row] = await tree.getChildren(file);
    return { file: tree.getTreeItem(file), item: tree.getTreeItem(row), row };
  };
  expect((await items()).item.label).toBe('Fix pricing');
  mocks.stat.mockImplementation(async (uri: Uri) => {
    if (uri === a) throw Object.assign(Error(), { code: 'FileNotFound' });
    return { type: 2 };
  });
  mocks.watchDelete.mock.lastCall?.[0](a);
  const missing = await items();
  expect(missing.file.description).toBe('file missing · 1');
  expect(missing.item.description).toBe('file missing · the old price');
  expect(missing.item.command).toBeUndefined();
  expect(projectFile).toHaveBeenCalledTimes(1);
  await trigger('refresh');
  expect((await items()).item.description).toContain('file missing');
  await trigger('open', missing.row);
  expect(api.open).not.toHaveBeenCalled();

  mocks.stat.mockRejectedValue(Object.assign(Error(), { code: 'NoPermissions' }));
  handle.changed();
  expect((await items()).item.description).toBe('file unavailable · the old price');
  mocks.stat.mockResolvedValue({ type: 1, size: 20 });
  mocks.watchCreate.mock.lastCall?.[0](a);
  expect((await items()).item.command?.command).toBe('mdEditor.annotations.open');
  expect(api.remove).not.toHaveBeenCalled();
});

it('reprojects a detached row after a disk change while the sidebar is hidden', async () => {
  const { tree, api } = mounted();
  const projectFile = vi.fn<NonNullable<AnnotationViewApi['projectFile']>>(async file => file);
  api.projectFile = projectFile;
  await tree.sourceFiles();
  projectFile.mockClear();
  mocks.watchChange.mock.lastCall?.[0](b);
  await tree.sourceFiles();
  expect(projectFile).toHaveBeenCalledWith(expect.objectContaining({ uri: b }), 20);
});

it('routes context actions to the selected source and updates grouping, filters and resolved visibility', async () => {
  const { api, tree, handle } = mounted();
  await trigger('groupByFile');
  const [folder] = await tree.getChildren();
  const files = await tree.getChildren(folder);
  const [, row] = await tree.getChildren(files[0]);
  await trigger('rename', row);
  await trigger('setType', row);
  await trigger('open', row);
  const sidecar = file('/.netmedia.md/projects/manual/annotations/fix-pricing.md');
  vi.mocked(api.sidecar).mockResolvedValue(sidecar);
  await trigger('revealFile', row);
  await trigger('remove', row);
  await trigger('resolve', row);
  expect(api.open).toHaveBeenCalledWith(a, 'c1', 'edit');
  expect(api.open).toHaveBeenCalledWith(a, 'c1', 'setType');
  expect(api.open).toHaveBeenCalledWith(a, 'c1', 'jump');
  expect(api.sidecar).toHaveBeenCalledWith(a, 'c1');
  expect(mocks.execute).toHaveBeenCalledWith('vscode.openWith', sidecar, 'default');
  expect(api.remove).toHaveBeenCalledWith(a, 'c1');
  expect(api.setStatus).toHaveBeenCalledWith(a, 'c1', 'resolved');

  await trigger('showResolved');
  expect(api.showResolved).toHaveBeenCalledWith(true);
  const [refreshedFolder] = await tree.getChildren();
  const [first] = await tree.getChildren(refreshedFolder);
  const restored = await tree.getChildren(first);
  expect(restored).toHaveLength(3);
  expect(tree.getTreeItem(restored[2]).contextValue).toBe('annotation.resolved');
  await trigger('reopen', restored[2]);
  expect(api.setStatus).toHaveBeenCalledWith(a, 'c2', 'open');
  await trigger('hideResolved');
  expect(api.showResolved).toHaveBeenLastCalledWith(false);
  await trigger('groupByType');
  expect((await tree.getChildren()).map(row => tree.getTreeItem(row).label)).toEqual(['Bookmarks', 'Comments']);

  mocks.picker.mockResolvedValue({ label: 'Bookmarks', value: 'bookmark' });
  await trigger('filter');
  expect(await tree.getChildren()).toHaveLength(1);
  api.files = () => [];
  handle.changed();
  expect(await tree.getChildren()).toEqual([]);
  await trigger('remove', row);
  expect(api.remove).toHaveBeenCalledTimes(1);
  await trigger('refresh');
  expect(api.refresh).toHaveBeenCalledOnce();
});

it('shows only netmedia.md annotations with no live TODO extension lookup', async () => {
  const { tree } = mounted(true);
  await vi.waitFor(async () => expect(await tree.getChildren()).toHaveLength(2));
  expect(mocks.ext).not.toHaveBeenCalled();
});

it('shows stale suggestions and toggles applied history without exposing discarded suggestions', async () => {
  const { tree, api } = mounted();
  api.files = () => [{ uri: a, anchors: [
    anchor('stale', 0, { type: 'suggestion', name: 'Stale proposal', suggestion: {
      original: 'old', proposed: 'new', selector: { type: 'TextQuoteSelector', exact: 'old', prefix: '', suffix: '' }, stale: true,
    } }),
    anchor('applied', 1, { type: 'suggestion', status: 'applied', name: 'Applied proposal' }),
    anchor('discarded', 2, { type: 'suggestion', status: 'discarded' }),
  ] }];
  const children = async () => {
    const [group] = await tree.getChildren();
    const [folder] = await tree.getChildren(group);
    const [file] = await tree.getChildren(folder);
    return (await tree.getChildren(file)).map(row => tree.getTreeItem(row));
  };
  expect(await children()).toMatchObject([{ label: 'Stale proposal', description: 'Stale', contextValue: 'suggestion.stale',
    command: { command: 'mdEditor.annotations.openSuggestion' } }]);
  await trigger('showApplied');
  expect(await children()).toMatchObject([{ label: 'Stale proposal' }, { label: 'Applied proposal', description: 'Applied', contextValue: 'suggestion.applied' }]);
  await trigger('hideApplied');
  expect(await children()).toHaveLength(1);
});

it.each([
  ['open', 'c1', 'open', 'jump'], ['rename', 'c1', 'open', 'edit'],
  ['setType', 'c1', 'open', 'setType'], ['reattach', 'c3', 'open', 'reattach'],
  ['remove', 'c1', 'remove'], ['resolve', 'c1', 'setStatus', 'resolved'], ['reopen', 'c2', 'setStatus', 'open'],
  ['openSuggestion', 'proposal', 'open', 'jump'], ['editSuggestion', 'proposal', 'open', 'edit'],
  ['previewSuggestion', 'proposal', 'reviewSuggestion', 'preview'],
  ['applySuggestion', 'proposal', 'reviewSuggestion', 'apply'],
  ['discardSuggestion', 'proposal', 'reviewSuggestion', 'discard'],
  ['revealFile', 'applied', 'sidecar'],
] as const)('runs %s for the tree item or a palette pick', async (command, id, action, arg?: string) => {
  const { api, tree } = mounted();
  const existing = api.files();
  api.files = () => existing.map(file => file.uri !== a ? file : { ...file, anchors: [
    ...file.anchors, anchor('proposal', 0, { type: 'suggestion' }),
    anchor('applied', 1, { type: 'suggestion', status: 'applied' }),
    anchor('discarded', 2, { type: 'suggestion', status: 'discarded' }),
  ] });
  const uri = id === 'c3' ? b : a;
  const roots = await tree.getChildren();
  await trigger('showResolved');
  await trigger('showApplied');
  type Row = Awaited<ReturnType<AnnotationsTree['getChildren']>>[number];
  const leaves = (row: Row): Row[] => row.kind === 'annotation' ? [row] : row.children.flatMap(leaves);
  const rows = (await tree.getChildren()).flatMap(leaves);
  const row = rows.find(row => row.kind === 'annotation' && row.anchor.id === id);
  expect(row).toBeDefined();
  await trigger(command, row);
  expect(mocks.picker).not.toHaveBeenCalled();
  expect(api[action]).toHaveBeenLastCalledWith(uri, id, ...(arg ? [arg] : []));
  await trigger(command, roots[0]);
  expect(api[action]).toHaveBeenCalledTimes(1);

  await trigger('hideResolved');
  await trigger('hideApplied');
  mocks.picker.mockImplementationOnce((picks: { target: { anchor: BookmarkAnchor }; description: string }[]) => {
    expect(picks.every(pick => !['discarded', 'd'].includes(pick.target.anchor.id))).toBe(true);
    const pick = picks.find(pick => pick.target.anchor.id === id);
    expect(pick?.description).toBe(uri.path.slice(1));
    return pick;
  });
  await trigger(command);
  expect(mocks.ready).toHaveBeenCalledOnce();
  expect(api[action]).toHaveBeenCalledTimes(2);
  expect(api[action]).toHaveBeenLastCalledWith(uri, id, ...(arg ? [arg] : []));
});

it('rechecks eligibility after the palette opens and does nothing on cancellation', async () => {
  const { api } = mounted();
  const existing = api.files();
  await trigger('resolve');
  expect(api.setStatus).not.toHaveBeenCalled();
  mocks.picker.mockImplementationOnce(picks => {
    api.files = () => existing.map(file => ({ ...file, anchors: file.anchors.map(anchor =>
      anchor.id === 'c1' ? { ...anchor, status: 'resolved' } : anchor) }));
    return picks.find((pick: { target: { anchor: BookmarkAnchor } }) => pick.target.anchor.id === 'c1');
  });
  await trigger('resolve');
  expect(api.setStatus).not.toHaveBeenCalled();
});
