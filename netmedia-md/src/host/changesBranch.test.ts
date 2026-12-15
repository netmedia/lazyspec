// @vitest-environment node
// Exercise branch discovery and the panel's three-way review baseline in isolated repositories.
import { execFile, execFileSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Memento, TextDocument, Uri, WebviewPanel } from 'vscode';
import { window } from 'vscode';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { HostMessage } from '../protocol';
import { ghostSourceHash } from '../shared/ghostSource';
import { Changes } from './changes';
import { branchOption, branchRefs, isSourcePick, listBranches, mergeBase, rememberBranch } from './changesBranch';
import { gitFile, type GitFile } from './changesGit';

const pickBranch = vi.hoisted(() => vi.fn());
vi.mock('vscode', () => ({ window: { showQuickPick: pickBranch, showWarningMessage: vi.fn() },
  commands: { executeCommand: vi.fn() }, EndOfLine: { CRLF: 2 } }));
vi.mock('node:child_process', async importOriginal => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return { ...actual, execFile: vi.fn(actual.execFile) };
});
vi.mock('./provider', () => ({ entriesFor: () => [] }));
vi.mock('./compare', () => ({}));
vi.mock('./changesGit', async importOriginal => ({
  ...await importOriginal<typeof import('./changesGit')>(), gitApi: () => undefined,
  gitFile: vi.fn(), watchGitRepository: vi.fn(), currentBlame: vi.fn(),
}));

let root: string;
let file: GitFile;
const name = 'notes [1].md';
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const ref = (name: string) => git('update-ref', name, 'HEAD');
const uri = (fsPath: string) => ({ fsPath, toString: () => fsPath }) as Uri;
function branchSession(working: string) {
  vi.mocked(gitFile).mockReturnValue(file);
  const document = { uri: uri(path.join(root, name)), getText: () => working, version: 1 } as TextDocument;
  const messages: HostMessage[] = [];
  const values = new Map<string, string>();
  const state = { keys: () => [...values.keys()], get: (key: string) => values.get(key),
    update: async (key: string, value: string) => { values.set(key, value); } } as Memento;
  const session = new Changes(document, { active: true } as WebviewPanel, m => messages.push(m), state);
  session.enabled = true;
  return { messages, session, state };
}

beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(path.join(tmpdir(), 'changes-branch-'));
  git('init', '-q', '-b', 'topic');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'core.autocrlf', 'false');
  await writeFile(path.join(root, name), 'base\n');
  git('add', '--', name);
  git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'base');
  file = { relative: name, repo: { rootUri: uri(root), state: { onDidChange: vi.fn() },
    show: async ref => git('show', ref + ':' + name) } };
});
afterEach(async () => { await rm(root, { force: true, recursive: true }); });

it('prefers the repository pick, then develop, checking local before origin', async () => {
  ref('refs/remotes/origin/develop');
  ref('refs/heads/main');
  expect((await branchOption(file))?.target).toBe('origin/develop');
  ref('refs/heads/develop');
  expect((await branchOption(file))?.target).toBe('develop');
  const values = new Map<string, string>();
  const state = { keys: () => [...values.keys()], get: (k: string) => values.get(k), update: async (k: string, v: string) => { values.set(k, v); } } as Memento;
  expect(await rememberBranch(file, state, 'main')).toBe(true);
  expect((await branchOption(file, state))?.target).toBe('main');
  git('branch', '-D', 'main');
  expect((await branchOption(file, state))?.target).toBe('develop');
});

it('resolves origin/HEAD before main, skips its symbolic alias in the picker, and falls back to master', async () => {
  ref('refs/remotes/origin/main');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
  expect((await branchOption(file))?.target).toBe('origin/main');
  ref('refs/heads/main');
  expect((await branchOption(file))?.target).toBe('main');
  ref('refs/remotes/origin/release');
  git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/release');
  expect((await branchOption(file))?.target).toBe('origin/release');
  expect(await listBranches(file)).toEqual(['main', 'topic', 'origin/main', 'origin/release']);
  git('symbolic-ref', '--delete', 'refs/remotes/origin/HEAD');
  expect((await branchOption(file))?.target).toBe('main');
  git('branch', '-D', 'main');
  git('update-ref', '-d', 'refs/remotes/origin/main');
  ref('refs/heads/master');
  expect((await branchOption(file))?.target).toBe('master');
  git('branch', '-D', 'master');
  expect(await branchOption(file)).toBeUndefined();
});

it('refreshes with the shared ancestor and HEAD, and accepts a range measured from HEAD', async () => {
  const ancestor = git('rev-parse', 'HEAD').trim();
  git('switch', '-qc', 'main');
  git('-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '-qm', 'target advanced');
  git('switch', '-q', 'topic');
  const head = 'committed prefix\nold\n';
  const working = 'committed prefix\nnew\n';
  await writeFile(path.join(root, name), head);
  git('add', '--', name);
  git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'feature');
  expect(await mergeBase(file, 'main')).toBe(ancestor);
  expect(await mergeBase(file, '--all')).toBeUndefined();
  expect(isSourcePick({ type: 'changesPickSource', source: 'branch', target: 'main~1' })).toBe(false);
  const { messages, session, state } = branchSession(working);
  ref('refs/heads/develop');
  pickBranch.mockResolvedValueOnce('main');
  await session.handle({ type: 'changesPickSource', source: 'branch' });
  expect(messages).toContainEqual(expect.objectContaining({ type: 'changesBase', source: 'branch', text: 'base\n', head }));
  expect(pickBranch).toHaveBeenCalledWith(['develop', 'main', 'topic'], expect.anything());
  expect((await branchOption(file, state))?.target).toBe('main');
  const start = head.indexOf('old');
  await session.handle({ type: 'changesReview', action: 'accept', sourceHash: ghostSourceHash(working),
    baseId: session.base!.baseId!, ranges: [{ baseFrom: start, baseTo: start + 3, from: start, to: start + 3 }] });
  expect(git('show', ':' + name)).toBe(working);
  expect(session.base?.source).toBe('branch');

  const gitCalls = () => vi.mocked(execFile).mock.calls.map(([, args]) => args?.[1]);
  vi.mocked(execFile).mockClear();
  await session.refresh();
  expect(gitCalls().filter(command => command === 'for-each-ref')).toHaveLength(1);
  expect(gitCalls()).toContain('merge-base');

  session.enabled = false;
  vi.mocked(execFile).mockClear();
  await session.refresh();
  expect(gitCalls()).toEqual(['for-each-ref']);
  expect(messages.at(-1)).toMatchObject({
    type: 'changesBase', source: 'branch', label: 'Branch · main', text: null,
    sources: expect.arrayContaining([expect.objectContaining({ label: 'Branch…' })]),
  });
  session.dispose();
});

it('distinguishes unrelated histories from Git failures during branch refresh', async () => {
  const unrelated = git('-c', 'commit.gpgsign=false', 'commit-tree', 'HEAD^{tree}', '-m', 'unrelated root').trim();
  git('update-ref', 'refs/heads/main', unrelated);
  const { session } = branchSession('base\n');
  await session.handle({ type: 'changesPickSource', source: 'branch', target: 'main' });
  expect(session.base).toMatchObject({ source: 'branch', text: null,
    unavailable: { detail: expect.stringContaining('There is no common ancestor') } });
  expect(session.base?.error).toBeUndefined();
  const blob = git('rev-parse', 'HEAD:' + name).trim();
  await expect(mergeBase(file, 'main', blob)).rejects.toMatchObject({ code: 128 });
  const branches = await branchRefs(file);
  const gitExec = vi.mocked(execFile);
  const run = gitExec.getMockImplementation()!;
  gitExec.mockImplementationOnce((_file, _args, options, callback) =>
    run(process.execPath, ['-e', ''], options, callback));
  await expect(mergeBase(file, 'main', 'HEAD', branches)).rejects.toThrow('Git returned an invalid merge base.');

  git('symbolic-ref', 'HEAD', 'refs/heads/unborn');
  await session.refresh();
  expect(session.base).toMatchObject({ source: 'branch', text: null, error: 'Could not read the selected base.',
    unavailable: { detail: 'Could not read the selected base. No changes are shown.' } });

  file.gitPath = path.join(root, 'missing-git');
  await session.refresh();
  expect(session.base).toMatchObject({ source: 'branch', label: 'Branch · main', text: null,
    error: 'Could not read the selected base.' });
  session.dispose();
});

it('rejects a stale Accept when HEAD drops the file before the action', async () => {
  const before = '';
  const working = 'new work\n';
  await writeFile(path.join(root, name), before);
  git('add', '--', name);
  git('-c', 'commit.gpgsign=false', 'commit', '-qm', 'empty the note');
  const ancestor = git('rev-parse', 'HEAD').trim();
  ref('refs/heads/main');
  const { session } = branchSession(working);
  await session.handle({ type: 'changesPickSource', source: 'branch', target: 'main' });
  expect(session.base).toMatchObject({ text: before, head: before });

  const emptyTree = git('mktree').trim();
  const deleted = git('-c', 'commit.gpgsign=false', 'commit-tree', emptyTree, '-p', ancestor, '-m', 'delete note').trim();
  git('update-ref', 'HEAD', deleted);
  await session.handle({ type: 'changesReview', action: 'accept', sourceHash: ghostSourceHash(working),
    baseId: session.base!.baseId!, ranges: 'all' });

  expect(window.showWarningMessage).toHaveBeenCalledWith(expect.stringContaining('comparison base changed'));
  expect(git('show', ':' + name)).toBe(before);
  expect(session.base).toMatchObject({ source: 'branch', text: null, unavailable: { label: 'New file · staged' } });
  session.dispose();
});
