// @vitest-environment node
// Real index transactions against unsaved document text, isolated from the working repository.
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Uri } from 'vscode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assertNoConflicts, gitFile, type GitApi, readChangesBase, missingAtRef, readReviewIndex, ReviewConflictError, stageReview } from './changesGit';

vi.mock('vscode', () => ({}));

describe('Git review transactions', () => {
  let root: string;
  const name = 'review notes [1].md';
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  const file = () => ({ relative: name, repo: { rootUri: { fsPath: root } as Uri,
    state: { onDidChange: vi.fn() }, show: vi.fn() } });
  const stage = (base: string, selected: string, eol: '\n' | '\r\n' = '\n', indexBase = true) =>
    stageReview(file(), base, selected, () => true, eol, indexBase);
  beforeEach(async () => {
    const parent = process.env.NETMEDIA_REVIEW_TMP || tmpdir();
    await mkdir(parent, { recursive: true });
    root = await mkdtemp(path.join(parent, 'review-index-'));
    git('init', '-q');
    git('config', 'core.autocrlf', 'false');
  });
  afterEach(async () => { if (root) await rm(root, { recursive: true, force: true }); });

  it('requires a committed HEAD version to review a file in branch mode', async () => {
    await writeFile(path.join(root, name), 'new work');
    const tree = git('write-tree').trim();
    const commit = git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      'commit-tree', tree, '-m', 'empty').trim();
    const fixture = file();
    const uri = { fsPath: path.join(root, name) } as Uri;
    const branch = (headRef = commit) => readChangesBase(fixture, uri,
      { source: 'branch', ref: commit, headRef, gitAvailable: true });
    fixture.repo.show.mockImplementation(async ref => git('show', ref + ':' + name));
    expect(await branch()).toMatchObject({ text: null, unavailable: { label: 'Untracked' } });
    git('add', '-N', '--', name);
    expect(await branch()).toMatchObject({ text: null, unavailable: { label: 'Untracked' } });
    git('add', '--', name);
    expect(await branch()).toMatchObject({ text: null, unavailable: { label: 'New file · staged' } });

    const head = git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
      'commit-tree', git('write-tree').trim(), '-p', commit, '-m', 'add note').trim();
    git('update-ref', 'HEAD', head);
    expect(await branch(head)).toEqual({ text: '', head: 'new work' });
  });

  it('uses the executable selected by VS Code Git', async () => {
    const gitPath = path.join(root, 'missing custom git');
    const api = { git: { path: gitPath }, getRepository: () => file().repo } as Partial<GitApi>;
    const target = gitFile(api as GitApi, { fsPath: path.join(root, name) } as Uri);
    expect(target?.gitPath).toBe(gitPath);
    await expect(readReviewIndex(target!)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('stages exactly one unsaved hunk, then all remaining changes, preserving CRLF and missing final newline', async () => {
    const before = 'Old heading\r\nMiddle\r\nLast line';
    const partial = 'New heading\r\nMiddle\r\nLast line';
    const all = 'New heading\r\nMiddle\r\nNew final line';
    await writeFile(path.join(root, name), before);
    git('add', '--', name);
    const tree = git('write-tree').trim();
    await stage(before, partial, '\r\n');
    expect(git('diff', '--cached', '--unified=0', tree, '--', name).split('@@ -1 +1 @@\n')[1])
      .toBe('-Old heading\r\n+New heading\r\n');
    expect((await readReviewIndex(file())).text).toBe(partial);
    await stage(partial, all, '\r\n');
    expect(git('show', ':' + name)).toBe(all);
    expect(await readFile(path.join(root, name), 'utf8')).toBe(before);
  });

  it('creates an untracked index entry from just the selected text and honors Git EOL normalization', async () => {
    await writeFile(path.join(root, '.gitattributes'), '*.md text eol=crlf\n');
    await writeFile(path.join(root, name), 'disk only\r\n');
    expect(await readReviewIndex(file())).toMatchObject({ text: '' });
    await expect(stage('', 'unsaved\n', '\r\n')).rejects.toThrow('refreshed');
    await stage('', 'unsaved\n', '\r\n', false);
    expect(git('show', ':' + name)).toBe('unsaved\n');
    expect(await readFile(path.join(root, name), 'utf8')).toBe('disk only\r\n');
  });

  it('preserves independent staged changes when comparing to a historical base', async () => {
    const base = 'old\nanchor\nlast\n';
    await writeFile(path.join(root, name), 'old\nanchor\nstaged\n');
    git('add', '--', name);
    await stage(base, 'new\nanchor\nlast\n', '\n', false);
    expect(git('show', ':' + name)).toBe('new\nanchor\nstaged\n');
    await expect(stage(base, 'other\nanchor\nlast\n', '\n', false)).rejects.toThrow('overlaps');
    await expect(stage(base, 'other\nanchor\nlast\n')).rejects.toThrow('refreshed');
    expect(git('show', ':' + name)).toBe('new\nanchor\nstaged\n');
  });

  it('keeps an adjacent staged line and detects an external index update during staging', async () => {
    const base = 'old\nnext\n';
    await writeFile(path.join(root, name), 'old\nalready staged\n');
    git('add', '--', name);
    await stage(base, 'accepted\nnext\n', '\n', false);
    const staged = 'accepted\nalready staged\n';
    expect(git('show', ':' + name)).toBe(staged);
    await writeFile(path.join(root, name), 'intervening edit\n');
    let checks = 0;
    await expect(stageReview(file(), staged, '', () => {
      if (++checks === 2) git('add', '--', name);
      return true;
    }, '\n', true)).rejects.toThrow('refreshed');
    expect(git('show', ':' + name)).toBe('intervening edit\n');
  });

  it('keeps an existing BOM when replacing the first line and stages a new file using its document encoding', async () => {
    await writeFile(path.join(root, name), '\ufeffbefore\r\nkeep');
    git('add', '--', name);
    expect(await readReviewIndex(file())).toMatchObject({ text: 'before\r\nkeep', bom: true });
    await stage('before\r\nkeep', 'after\nkeep', '\r\n');
    expect(git('show', ':' + name)).toBe('\ufeffafter\r\nkeep');
    const freshFile = { ...file(), relative: 'new.md' };
    await writeFile(path.join(root, freshFile.relative), 'disk');
    await stageReview(freshFile, '', 'new', () => true, '\n', false, true);
    expect(git('show', ':new.md')).toBe('\ufeffnew');
  });

  it('refuses to join a staged EOF addition onto an accepted unterminated line', async () => {
    await writeFile(path.join(root, name), 'first\nexisting stage');
    git('add', '--', name);
    await expect(stage('first\n', 'first', '\n', false)).rejects.toThrow('overlaps');
    expect(git('show', ':' + name)).toBe('first\nexisting stage');
  });

  it('distinguishes an unborn HEAD and an absent path from an invalid historical ref', async () => {
    expect(await missingAtRef(file(), 'HEAD')).toBe(true);
    await writeFile(path.join(root, 'other.md'), 'tracked');
    git('add', '--', 'other.md');
    expect(await missingAtRef(file(), git('write-tree').trim())).toBe(true);
    await expect(missingAtRef(file(), 'bad00000')).rejects.toThrow();
  });

  it('refuses ignored files, stale documents and unresolved merge entries', async () => {
    await writeFile(path.join(root, name), 'a');
    await writeFile(path.join(root, '.gitignore'), '*.md\n');
    await expect(stage('', 'a', '\n', false)).rejects.toThrow('ignores');
    await writeFile(path.join(root, '.gitignore'), '');
    await expect(stageReview(file(), '', 'a', () => false, '\n', false)).rejects.toThrow('refreshed');
    expect(git('ls-files')).toBe('');
    const oid = git('hash-object', '-w', name).trim();
    execFileSync('git', ['update-index', '--index-info'], { cwd: root, input: '100644 ' + oid + ' 2\tother.md\n' });
    await expect(assertNoConflicts(file())).rejects.toBeInstanceOf(ReviewConflictError);
    await expect(stage('', 'a')).rejects.toThrow('merge conflicts');
    expect(git('ls-files', '--stage', name)).toBe('');
  });
});
