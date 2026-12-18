// @vitest-environment node
// Exercise review requests against a real Git index and a VS Code WorkspaceEdit recorder.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { TextDocument, Uri, WebviewPanel } from 'vscode';
import { afterEach, expect, it, vi } from 'vitest';
import type { ChangesSource, HostMessage, ReviewRange } from '../protocol';
import { ghostSourceHash } from '../shared/ghostSource';
import { changesFor } from './changes';

interface Point { line: number; character: number }
interface Replacement { uri: Uri; range: { start: Point; end: Point }; text: string }
interface Edit { replacements: Replacement[] }

const host = vi.hoisted(() => ({
  apply: vi.fn<(edit: Edit) => Promise<boolean>>(),
  notice: vi.fn(),
  getRepository: vi.fn(),
  onEvent: () => ({ dispose() {} }),
  status: { text: '', tooltip: undefined, show: vi.fn(), hide: vi.fn() },
  source: 'staged' as ChangesSource,
}));

vi.mock('./provider', () => ({ entriesFor: () => [] }));
vi.mock('./compare', () => ({}));
vi.mock('vscode', () => ({
  EndOfLine: { LF: 1, CRLF: 2 },
  StatusBarAlignment: { Right: 2 },
  Disposable: { from: host.onEvent },
  RelativePattern: class {},
  Position: class { constructor(public line: number, public character: number) {} },
  Range: class { constructor(public start: Point, public end: Point) {} },
  WorkspaceEdit: class {
    replacements: Replacement[] = [];
    replace(uri: Uri, range: Replacement['range'], text: string) { this.replacements.push({ uri, range, text }); }
  },
  workspace: {
    isTrusted: true,
    getConfiguration: () => ({
      get: (name: string, fallback: unknown) => name === 'mdEditor.trackChanges.source' ? host.source : fallback,
    }),
    createFileSystemWatcher: () => ({
      onDidChange: host.onEvent, onDidCreate: host.onEvent, onDidDelete: host.onEvent, dispose() {},
    }),
    applyEdit: host.apply,
    fs: {
      stat: (uri: Uri) => stat(uri.fsPath),
      readFile: (uri: Uri) => readFile(uri.fsPath),
    },
  },
  env: {},
  extensions: {
    getExtension: () => ({ activate: async () => ({ getAPI: () => ({
      state: 'initialized',
      getRepository: host.getRepository,
      openRepository: async () => null,
      onDidChangeState: host.onEvent, onDidOpenRepository: host.onEvent, onDidCloseRepository: host.onEvent,
    }) }) }),
  },
  commands: { executeCommand: vi.fn() },
  window: {
    showInformationMessage: host.notice, showWarningMessage: host.notice, showErrorMessage: host.notice,
    createStatusBarItem: () => host.status,
  },
}));

const normalize = (text: string) => text.replace(/\r\n/g, '\n');
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.clearAllMocks();
});

function uri(file: string): Uri {
  return { scheme: 'file', fsPath: file, toString: () => file } as Uri;
}

async function fixture(base: string, current: string, initial: 'indexed' | 'untracked' | 'outside' = 'indexed', source: ChangesSource = 'staged') {
  host.source = source;
  const parent = process.env.NETMEDIA_REVIEW_TMP || tmpdir();
  await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(join(parent, 'review-host-'));
  let dispose = () => {};
  cleanups.push(async () => { dispose(); await rm(dir, { recursive: true, force: true }); });
  const name = 'working note.md';
  const file = uri(join(dir, name));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  let head: string | undefined;
  const recordHead = () => {
    const tree = git('write-tree').trim();
    head = git('-c', 'user.name=Review test', '-c', 'user.email=review@example.test',
      'commit-tree', tree, '-m', 'Comparison fixture').trim();
    git('update-ref', 'HEAD', head);
  };
  await writeFile(file.fsPath, base);
  let tree = '';
  if (initial !== 'outside') {
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
    await writeFile(join(dir, '.gitattributes'), '*.md -text\n');
    if (initial === 'indexed') git('add', '--', name);
    tree = git('write-tree').trim();
    host.getRepository.mockReturnValue({
      rootUri: uri(dir),
      state: { onDidChange: host.onEvent, mergeChanges: [], get HEAD() { return { commit: head }; } },
      show: async (ref: string) => git('show', ref + ':' + name),
    });
  } else host.getRepository.mockReturnValue(null);

  let text = current;
  let version = 1;
  const eol = current.includes('\r\n') ? '\r\n' : '\n';
  const positionAt = (offset: number): Point => {
    const lines = text.slice(0, offset).split(eol);
    return { line: lines.length - 1, character: lines.at(-1)!.length };
  };
  const offsetAt = (point: Point) => text.split(eol).slice(0, point.line)
    .reduce((n, line) => n + line.length + eol.length, point.character);
  const document = {
    uri: file, eol: eol === '\n' ? 1 : 2, getText: () => text, get version() { return version; },
    positionAt, offsetAt,
  } as unknown as TextDocument;
  const undo: string[] = [];
  host.apply.mockImplementation(async edit => {
    const replacements = edit.replacements.map(change => {
      expect(change.uri).toBe(file);
      return { from: offsetAt(change.range.start), to: offsetAt(change.range.end), text: change.text };
    }).sort((a, b) => b.from - a.from);
    undo.push(text);
    for (const change of replacements) text = text.slice(0, change.from) + change.text + text.slice(change.to);
    version++;
    return true;
  });
  let receive = (_input: unknown) => {};
  const panel = {
    active: true, visible: true,
    webview: {
      onDidReceiveMessage: (handler: (input: unknown) => void) => { receive = handler; return host.onEvent(); },
    },
    onDidDispose: (fn: () => void) => { dispose = fn; },
    onDidChangeViewState: host.onEvent,
  } as unknown as WebviewPanel;
  const posted: HostMessage[] = [];
  const session = changesFor(document, panel, message => posted.push(message));
  session.enabled = true;
  await session.refresh();
  const review = (action: 'accept' | 'reject', ranges: ReviewRange[] | 'all', hash = ghostSourceHash(normalize(text))) =>
    session.handle({ type: 'changesReview', action, ranges, sourceHash: hash, baseId: session.base!.baseId! });
  return { git, tree, dir, name, file, document, session, review, receive, posted, undo, recordHead };
}

it('stages an unsaved hunk at the start, then accepts all through the index, preserving CRLF and the missing final newline', async () => {
  const base = 'old first\r\nanchor\r\nold last';
  const current = 'new first\r\nanchor\r\nnew last';
  const f = await fixture(base, current);
  await f.review('accept', [{ from: 0, to: 9, baseFrom: 0, baseTo: 9 }]);
  expect(f.git('show', ':' + f.name)).toBe('new first\r\nanchor\r\nold last');
  const diff = f.git('diff', '--cached', '--unified=0', f.tree, '--', f.name);
  expect(diff.slice(diff.indexOf('@@'))).toBe('@@ -1 +1 @@\n-old first\r\n+new first\r\n');
  expect(f.session.base?.text?.replace(/\r\n/g, '\n')).toBe('new first\nanchor\nold last');
  f.session.reviewAll('accept');
  expect(f.posted.at(-1)).toEqual({ type: 'changesReviewAll', action: 'accept' });
  await f.review('accept', 'all');
  expect(f.git('show', ':' + f.name)).toBe(current);
  expect(f.document.getText()).toBe(current);
  expect(f.document.version).toBe(1);
  expect(host.apply).not.toHaveBeenCalled();
  expect(await readFile(f.file.fsPath, 'utf8')).toBe(base);
});

it('rejects only the final hunk in a CRLF document, leaving disk and index intact', async () => {
  const base = 'old first\r\nanchor\r\nold last';
  const current = 'first replacement\r\nanchor\r\nnew last';
  const f = await fixture(base, current);
  await f.review('reject', [{
    from: normalize(current).indexOf('new last'), to: normalize(current).length,
    baseFrom: normalize(base).indexOf('old last'), baseTo: normalize(base).length,
  }]);
  expect(f.document.getText()).toBe('first replacement\r\nanchor\r\nold last');
  expect(f.undo).toEqual([current]);
  expect(f.git('show', ':' + f.name)).toBe(base);
  expect(await readFile(f.file.fsPath, 'utf8')).toBe(base);
});

it('rejects all changes with one workspace edit', async () => {
  const base = 'one\r\ntwo\r\nthree\r\n';
  const current = 'replacement\r\ntwo\r\n';
  const f = await fixture(base, current);
  f.session.reviewAll('reject');
  expect(f.posted.at(-1)).toEqual({ type: 'changesReviewAll', action: 'reject' });
  await f.review('reject', 'all');
  expect(f.document.getText()).toBe(base);
  expect(f.undo).toEqual([current]);
  expect(host.apply).toHaveBeenCalledTimes(1);
  expect(f.git('show', ':' + f.name)).toBe(base);
});

it('refuses a stale visual projection before either review operation', async () => {
  const f = await fixture('base\n', 'current\n');
  const stale = ghostSourceHash('previous revision\n');
  await f.review('accept', 'all', stale);
  await f.review('reject', 'all', stale);
  expect(f.document.getText()).toBe('current\n');
  expect(f.git('show', ':' + f.name)).toBe('base\n');
  expect(host.apply).not.toHaveBeenCalled();
});

it('supports Reject against the saved document for a file in Git', async () => {
  const f = await fixture('saved', 'local edit', 'indexed', 'save');
  expect(f.session.base?.source).toBe('save');
  await f.review('accept', 'all');
  expect(f.document.getText()).toBe('local edit');
  await f.review('reject', 'all');
  expect(f.document.getText()).toBe('saved');
  expect(f.undo).toEqual(['local edit']);
});

it('reports Git states through the host, then resumes review once HEAD contains the file', async () => {
  const f = await fixture('original\n', 'edited\n', 'untracked', 'head');
  f.git('add', '--', '.gitattributes');
  f.recordHead();
  await f.session.refresh();
  const unavailable = (label: string) => {
    expect(f.session.base).toMatchObject({ text: null, unavailable: { label } });
    expect(host.status).toMatchObject({ text: 'Changes: ' + label.toLowerCase(), tooltip: expect.stringContaining('No changes are shown.') });
  };
  unavailable('Untracked');
  await f.session.handle({ type: 'changesStatus', current: 1, total: 1 });
  expect(f.session.count).toBeUndefined();
  for (const dir of [-1, 1] as const) f.session.navigate(dir);
  expect(host.notice).toHaveBeenCalledTimes(2);
  expect(host.notice).toHaveBeenLastCalledWith('No changes to review.');
  expect(f.posted).not.toContainEqual(expect.objectContaining({ type: 'changesNavigate' }));
  f.session.reviewAll('accept');
  expect(f.posted).not.toContainEqual(expect.objectContaining({ type: 'changesReviewAll' }));

  const ignore = join(f.dir, '.gitignore');
  await writeFile(ignore, '*.md\n');
  await f.session.refresh();
  unavailable('Ignored');

  await writeFile(ignore, '');
  f.git('add', '-N', '--', f.name);
  await f.session.refresh();
  unavailable('Untracked');
  f.git('add', '--', f.name);
  await f.session.refresh();
  unavailable('New file · staged');

  f.recordHead();
  await f.session.refresh();
  expect(f.session.base?.text).toBe('original\n');
  expect(f.session.base?.unavailable).toBeUndefined();
  await f.session.handle({ type: 'changesStatus', current: 1, total: 1 });
  expect(host.status).toMatchObject({ text: 'Changes 1/1 · vs HEAD', tooltip: undefined });
});

it('reports no comparison outside Git, including when Last save is selected', async () => {
  const f = await fixture('saved', 'local edit', 'outside', 'save');
  expect(f.session.base).toMatchObject({ text: null, unavailable: { label: 'Not in Git' } });
  expect(host.status.text).toBe('Changes: not in git');
  f.session.reviewAll('reject');
  expect(f.posted).not.toContainEqual(expect.objectContaining({ type: 'changesReviewAll' }));
});

it('refuses review with a message if a conflict appears elsewhere in the repository', async () => {
  const f = await fixture('base', 'working text');
  const oid = f.git('rev-parse', ':' + f.name).trim();
  execFileSync('git', ['update-index', '--index-info'], {
    cwd: f.dir, input: '100644 ' + oid + ' 2\tconflict.md\n',
  });
  await f.review('reject', 'all');
  await f.review('accept', 'all');
  expect(host.notice.mock.calls.flat().join(' ')).toMatch(/conflict/i);
  expect(f.git('ls-files', '--unmerged')).toContain('conflict.md');
  expect(f.git('show', ':' + f.name)).toBe('base');
  expect(f.document.getText()).toBe('working text');
  expect(host.apply).not.toHaveBeenCalled();
});

it('dispatches validated review messages through the Word View panel', async () => {
  const f = await fixture('base', 'working text');
  const message = {
    type: 'changesReview', action: 'reject', ranges: 'all',
    baseId: f.session.base!.baseId, sourceHash: ghostSourceHash(f.document.getText()),
  };
  f.receive({ ...message, ranges: [{ from: -1 }] });
  expect(host.apply).not.toHaveBeenCalled();
  const postedBefore = f.posted.length;
  // The review ends with a refresh whose blame runs git after the new base is posted: wait for it, so no git
  // process still has the temp repository as its working folder when the test deletes it (EBUSY on Windows).
  const refreshes: Promise<void>[] = [];
  const refresh = f.session.refresh.bind(f.session);
  vi.spyOn(f.session, 'refresh').mockImplementation((blameOnly?: boolean) => {
    const done = refresh(blameOnly);
    refreshes.push(done);
    return done;
  });
  f.receive(message);
  await vi.waitFor(() => {
    expect(f.document.getText()).toBe('base');
    expect(f.posted.length).toBeGreaterThan(postedBefore);
    expect(refreshes.length).toBeGreaterThan(0);
  });
  await Promise.all(refreshes);
  expect(host.apply).toHaveBeenCalledTimes(1);
});
