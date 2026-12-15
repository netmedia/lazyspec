// @vitest-environment node
// Exercise annotation report and search commands with VS Code boundary doubles.
import type { ExtensionContext, OutputChannel, Uri } from 'vscode';
import { beforeEach, expect, it, vi } from 'vitest';
import * as path from 'node:path';
import type { BookmarkAnchor } from '../protocol';
import { setupAnnotationCommands } from './bookmarksCommands';
import type { AnnotationProject } from './bookmarksStorage';
import type { AnnotationViewApi } from './bookmarksView';
import { annotationProjection } from './bookmarksProjection';

const mocks = vi.hoisted(() => ({
  commands: new Map<string, (uri?: Uri) => Promise<void>>(), pick: vi.fn(), open: vi.fn(), show: vi.fn(),
  source: vi.fn(), stat: vi.fn(), info: vi.fn(), warn: vi.fn(), importTodo: vi.fn(),
}));
const root = file(path.resolve('workspace-a'));
const other = file(path.resolve('workspace-b'));
const manual = file(path.join(root.fsPath, 'manual'));
const first = file(path.join(manual.fsPath, 'guide (v2).md'));
const second = file(path.join(manual.fsPath, 'other.markdown'));
const sibling = file(path.join(root.fsPath, 'manual-old', 'not-here.md'));
const outside = file(path.join(other.fsPath, 'outside.md'));
const folderA = { name: 'workspace-a', uri: root };
const folderB = { name: 'workspace-b', uri: other };

function file(fsPath: string): Uri {
  return { fsPath, scheme: 'file', authority: '', path: fsPath.split(path.sep).join('/'), toString: () => 'file:' + fsPath } as Uri;
}

function appUri({ scheme, authority, path, query }: Parameters<typeof import('vscode').Uri.from>[0]): Uri {
  return { scheme, authority, path, query, toString: () => scheme + '://' + authority + path + '?' + encodeURIComponent(query ?? '') } as Uri;
}

vi.mock('vscode', () => ({
  env: { uriScheme: 'vscode-insiders' }, ExtensionMode: { Test: 3 }, TabInputCustom: class {},
  Uri: { from: appUri, file, joinPath: (base: Uri, ...parts: string[]) => file(path.join(base.fsPath, ...parts)) },
  commands: {
    registerCommand: (key: string, command: (uri?: Uri) => Promise<void>) => {
      mocks.commands.set(key, command);
      return { dispose() {} };
    },
  },
  FileType: { File: 1, Directory: 2 },
  workspace: {
    fs: { stat: mocks.stat },
    get workspaceFolders() { return [folderA, folderB]; },
    getWorkspaceFolder: (uri: Uri) => uri.fsPath.startsWith(other.fsPath) ? folderB : folderA,
    asRelativePath: (uri: Uri) => path.relative(root.fsPath, uri.fsPath).split(path.sep).join('/'),
    openTextDocument: mocks.open,
  },
  window: {
    get activeTextEditor() { return { document: { uri: first } }; },
    tabGroups: { activeTabGroup: {} }, showTextDocument: mocks.show,
    showQuickPick: mocks.pick, showInformationMessage: mocks.info, showWarningMessage: mocks.warn,
  },
}));
vi.mock('./bookmarksTodoImport', () => ({ annotationSource: mocks.source, importNetmediaTodo: mocks.importTodo }));
vi.mock('./resourcePaths', () => ({ canonicalFileIn: async (name: string) => name }));

function mark(id: string, attributes: Partial<BookmarkAnchor> = {}): BookmarkAnchor {
  return { id, index: 0, offset: 0, fingerprint: { block: 0, before: null, after: null }, preview: '', ...attributes };
}
const history = { original: 'Historical', proposed: 'New text', selector: { type: 'TextQuoteSelector' as const, exact: 'Historical', prefix: '', suffix: '' } };

async function fixture() {
  const projection = await annotationProjection('Old section\n\nAnchor needle is here.\n');
  const anchored = projection.importMark('anchor', { kind: 'bug', file: 'guide.md', note: 'Body match on\nsecond line.',
    quote: 'Anchor needle', line: 3, resolved: true });
  const api: AnnotationViewApi = {
    files: () => [
      { uri: outside, anchors: [mark('outside', { note: 'Other project' })] },
      { uri: second, anchors: [mark('other', { type: 'suggestion', status: 'applied', suggestion: history })] },
      { uri: first, anchors: [{ ...anchored, name: 'Pricing lookup' }, mark('lost', { name: 'Lost', type: 'question',
        quote: { type: 'TextQuoteSelector', exact: 'totally missing anchor', prefix: '', suffix: '' }, note: 'Check this' })] },
      { uri: sibling, anchors: [mark('sibling', { note: 'Sibling folder' })] },
    ],
    open: vi.fn(), sidecar: vi.fn(), remove: vi.fn(), reviewSuggestion: vi.fn(), setStatus: vi.fn(), refresh: vi.fn(), showResolved: vi.fn(),
  };
  const ctx = { extensionMode: 3, subscriptions: [], globalStorageUri: file(path.resolve('profile', 'globalStorage', 'netmedia.md')) } as unknown as ExtensionContext;
  const output = { appendLine: vi.fn() } as unknown as OutputChannel;
  const project = { root: root.fsPath } as AnnotationProject;
  const link = setupAnnotationCommands(ctx, api, async () => {}, () => project, output);
  return { api, link, output, project, ctx };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.commands.clear();
  mocks.stat.mockResolvedValue({ type: 1, size: 50 });
  mocks.source.mockResolvedValue('Top\n\nAdded paragraph\n\nAnchor needle is here.\n');
  mocks.open.mockResolvedValue({ isUntitled: true });
});
const run = (name: string, uri?: Uri) => mocks.commands.get('mdEditor.annotations.' + name)!(uri);

it('opens an untitled grouped report for the exact folder and resolves current anchors', async () => {
  const { api, link } = await fixture();
  await run('report', manual);
  expect(mocks.open).toHaveBeenCalledOnce();
  const report: string = mocks.open.mock.calls[0][0].content;
  expect(mocks.open.mock.calls[0][0].language).toBe('markdown');
  expect(mocks.show).toHaveBeenCalledWith({ isUntitled: true }, { preview: false });
  expect(report).toContain('## manual/guide (v2).md');
  expect(report).toContain('## manual/other.markdown');
  expect(report).not.toContain('Sibling folder');
  expect(report).not.toContain('Other project');
  expect(report).toContain('**Type** bug · **Status** resolved · **Anchor** attached');
  expect(report).toContain('**Type** question · **Status** open · **Anchor** detached');
  expect(report).toContain('**Type** suggestion · **Status** applied · **Anchor** detached');
  expect(report).toContain('Body match on\nsecond line.');
  expect(report).toContain('**Quoted anchor**\n\n```\nAnchor needle\n```');
  const entry = report.split('### Pricing lookup')[1];
  const url = new URL(/\[Jump to annotation\]\(<([^>]+)>\)/.exec(entry)![1]);
  const uri = appUri({ scheme: url.protocol.slice(0, -1), authority: url.host, path: url.pathname, query: decodeURIComponent(url.search.slice(1)) });
  await link(uri);
  expect(api.open).toHaveBeenCalledWith(first, 'anchor', 'jump');
  await link(appUri({ ...uri, query: JSON.stringify([first.toString(), 'nonexistent']) }));
  expect(api.open).toHaveBeenCalledOnce();
  await run('report', first);
  expect(mocks.open.mock.lastCall?.[0].content).not.toContain('other.markdown');
});

it('searches names, note bodies and quotes across the current project and jumps to the pick', async () => {
  const { api } = await fixture();
  mocks.pick.mockImplementationOnce(async (items: { id: string }[]) => items.find(item => item.id === 'anchor'));
  await run('search');
  expect(mocks.pick).toHaveBeenCalledWith(expect.arrayContaining([
    expect.objectContaining({ label: 'Pricing lookup', detail: 'Pricing lookup · Body match on second line. · Anchor needle' }),
    expect.objectContaining({ label: 'Sibling folder' }),
    expect.objectContaining({ label: 'Historical' }),
  ]), { title: 'Search Annotations', matchOnDescription: true, matchOnDetail: true });
  expect(mocks.pick.mock.calls[0][0]).not.toEqual(expect.arrayContaining([expect.objectContaining({ id: 'outside' })]));
  expect(api.open).toHaveBeenCalledWith(first, 'anchor', 'jump');
});

it('shows missing sources and their stored quotes in reports and search', async () => {
  await fixture();
  mocks.stat.mockImplementation(async (uri: Uri) => {
    if (uri === first) throw Object.assign(Error(), { code: 'FileNotFound' });
    if (uri.fsPath === manual.fsPath) return { type: 2 };
    return { type: 1, size: 50 };
  });
  await run('report', first);
  const report: string = mocks.open.mock.lastCall?.[0].content;
  expect(report).toContain('## manual/guide (v2).md · file missing');
  expect(report).toContain('**Anchor** file missing');
  expect(report).toContain('**Quoted anchor**\n\n```\nAnchor needle\n```');
  expect(report).not.toContain('Jump to annotation');
  expect(mocks.source).not.toHaveBeenCalled();
  await run('search');
  expect(mocks.pick.mock.lastCall?.[0]).toContainEqual(expect.objectContaining({
    id: 'anchor', description: expect.stringContaining('file missing'), detail: expect.stringContaining('Anchor needle'),
  }));
});

it('opens the private sibling store and reports skipped marks in both channels', async () => {
  const { output, project, ctx } = await fixture();
  mocks.importTodo.mockResolvedValue({ added: 2, skipped: 3, skippedFiles: 2, known: 0 });
  await run('importTodo');
  const privateStore = path.join(path.dirname(ctx.globalStorageUri.fsPath), 'netmedia.todo', 'review-marks');
  expect(mocks.importTodo).toHaveBeenCalledWith(project, privateStore, expect.any(Function), false);
  const summary = 'Netmedia TODO import for workspace-a. Imported 2, already imported 0, skipped 3 marks across 2 non-Markdown files.';
  expect(mocks.info).toHaveBeenCalledWith(summary);
  expect(output.appendLine).toHaveBeenCalledWith(summary);
});
