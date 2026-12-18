// Git discovery, comparison bases, index-only review transactions, blame and history for track changes.
import * as vscode from 'vscode';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { lstat, realpath } from 'node:fs/promises';
import { align } from '../webview/compare/align';
import { MAX_BYTES } from '../protocol';
import type { ChangesSource, HostMessage, LineAuthor } from '../protocol';

interface Repository {
  rootUri: vscode.Uri;
  state: { HEAD?: { commit?: string }; mergeChanges?: readonly unknown[]; onDidChange: vscode.Event<void> };
  show(ref: string, file: string): Promise<string>;
}
export interface GitApi {
  readonly git?: { readonly path: string };
  state: 'uninitialized' | 'initialized';
  onDidChangeState: vscode.Event<'uninitialized' | 'initialized'>;
  openRepository(uri: vscode.Uri): Promise<Repository | null>;
  getRepository(uri: vscode.Uri): Repository | null;
  onDidOpenRepository: vscode.Event<Repository>;
  onDidCloseRepository: vscode.Event<Repository>;
  toGitUri(uri: vscode.Uri, ref: string): vscode.Uri;
}
export async function gitApi(uri: vscode.Uri): Promise<GitApi | undefined> {
  if (!vscode.workspace.isTrusted || vscode.env.remoteName || uri.scheme !== 'file' ||
      !vscode.workspace.getConfiguration('git', uri).get('enabled', true)) return;
  const extension = vscode.extensions.getExtension('vscode.git');
  try {
    const exports = await extension?.activate();
    return exports && exports.enabled !== false ? exports.getAPI(1) : undefined;
  }
  catch { return undefined; }
}

export const validCommit = (value: string): boolean => /^[0-9a-f]{4,64}$/.test(value);

export interface GitFile { repo: Repository; relative: string; gitPath?: string }

export function gitFile(api: GitApi | undefined, uri: vscode.Uri): GitFile | undefined {
  let repo: Repository | null | undefined;
  try { repo = api?.getRepository(uri); } catch { return; }
  if (!repo) return;
  const relative = path.relative(repo.rootUri.fsPath, uri.fsPath);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return;
  return { repo, relative, gitPath: api?.git?.path };
}

/** Custom editors are not visibleTextEditors, so Git does not discover their parent folders. */
export async function discoverGitRepository(api: GitApi, uri: vscode.Uri): Promise<void> {
  try { await api.openRepository(vscode.Uri.joinPath(uri, '..')); }
  catch { /* No accessible repository. */ }
}

export function watchGitApi(api: GitApi, refresh: (delay: number) => void, close: () => void): vscode.Disposable {
  return vscode.Disposable.from(
    api.onDidChangeState(() => refresh(0)), api.onDidOpenRepository(() => refresh(300)),
    api.onDidCloseRepository(() => { close(); refresh(300); }),
  );
}

export function watchGitRepository(file: GitFile, refresh: () => void): vscode.Disposable {
  // The Git API can take longer to report external commits for custom editors outside the workspace.
  const refs = vscode.workspace.createFileSystemWatcher(
    new vscode.RelativePattern(file.repo.rootUri, '.git/{HEAD,index,refs/heads/**,refs/remotes/**,packed-refs}'));
  return vscode.Disposable.from(file.repo.state.onDidChange(refresh), refs,
    refs.onDidCreate(refresh), refs.onDidChange(refresh), refs.onDidDelete(refresh));
}

function gitBytes(file: GitFile, args: string[], input?: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = execFile(file.gitPath || 'git', ['--literal-pathspecs', ...args], {
      cwd: file.repo.rootUri.fsPath, encoding: 'buffer', timeout: 5000, maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout) => {
      // Filter drivers can echo document text in stderr. Keep their output out of notifications.
      if (error) reject(Object.assign(new Error('Git could not complete the review operation.'),
        { code: error.killed || error.signal ? undefined : error.code }));
      else resolve(stdout);
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
}

export async function git(file: GitFile, args: string[], input?: string): Promise<string> {
  return (await gitBytes(file, args, input)).toString('utf8');
}

function parseBlame(text: string): LineAuthor[] {
  const metadata = new Map<string, Omit<LineAuthor, 'line'>>();
  const result: LineAuthor[] = [];
  let sha = '', line = 0;
  for (const row of text.split('\n')) {
    const header = /^([0-9a-f]{40}|[0-9a-f]{64}) (\d+) (\d+)(?: \d+)?$/.exec(row);
    if (header) {
      sha = header[1];
      line = Number(header[3]);
      if (!metadata.has(sha)) metadata.set(sha, { commit: /^0+$/.test(sha) ? null : sha, author: '', date: '', summary: '' });
      continue;
    }
    const info = metadata.get(sha);
    if (!info) continue;
    if (row.startsWith('author ')) info.author = row.slice(7);
    if (row.startsWith('author-time ')) info.date = new Date(Number(row.slice(12)) * 1000).toISOString();
    if (row.startsWith('summary ')) info.summary = row.slice(8);
    if (row.startsWith('\t')) result.push({ ...info, line, author: info.commit ? info.author : 'You' });
  }
  return result;
}

const uncommitted = (line: number): LineAuthor => ({ line, commit: null, author: 'You', date: '', summary: '' });

export async function currentBlame(file: GitFile, current: string): Promise<LineAuthor[] | undefined> {
  const lines = current.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (!lines.length) return [];
  try {
    return parseBlame(await git(file, ['blame', '--porcelain', '--contents', '-', '--', file.relative], current));
  } catch {
    // Unborn repositories and files not yet in HEAD have only uncommitted lines.
    try {
      const head = file.repo.state.HEAD?.commit;
      if ((!head && (await git(file, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true') ||
          (head && !(await git(file, ['ls-tree', head, '--', file.relative])).trim()))
        return lines.map((_, i) => uncommitted(i + 1));
    } catch { /* Git unavailable. */ }
    return undefined;
  }
}

export async function blame(file: GitFile, added: LineAuthor[], base: string, ref: string | undefined, isCurrent: () => boolean) {
  const deadline = Date.now() + 10000;
  const run = (args: string[], input?: string) => {
    if (!isCurrent() || Date.now() >= deadline) throw new Error('Blame cancelled');
    return git(file, args, input);
  };
  try {
    const lines = base.split('\n');
    if (lines.at(-1) === '') lines.pop();
    const removed = lines.map((_, i) => uncommitted(i + 1));
    const head = file.repo.state.HEAD?.commit;
    if (ref && head && !head.startsWith(ref)) {
      const reverse = parseBlame(await run(['blame', '--reverse', '--porcelain', ref + '..HEAD', '--', file.relative]));
      const removers = new Map<string, Omit<LineAuthor, 'line'>>();
      for (const entry of reverse) {
        if (!entry.commit || entry.commit === head) continue;
        let info = removers.get(entry.commit);
        if (!info) {
          const child = (await run(['rev-list', '--ancestry-path', '--reverse', entry.commit + '..HEAD'])).split('\n')[0];
          if (!validCommit(child)) throw new Error('Missing remover commit');
          const [commit, author, date, summary] = (await run(['show', '-s', '--format=%H%x00%an%x00%aI%x00%s', child, '--'])).trimEnd().split('\0');
          info = { commit, author, date, summary };
          removers.set(entry.commit, info);
        }
        removed[entry.line - 1] = { ...info, line: entry.line };
      }
    }
    return { added, removed };
  } catch { return undefined; }
}

export async function commits(file: GitFile) {
  const log = await git(file, ['log', '-50', '--format=%H%x00%ar%x00%s%x00%an', '--', file.relative]);
  return log.trimEnd().split('\n').flatMap(row => {
    const [commit, date, subject, author] = row.split('\0');
    return validCommit(commit) ? [{ commit, label: commit.slice(0, 7) + ' · ' + date + ' · ' + subject, description: author }] : [];
  });
}

export class ReviewConflictError extends Error {
  constructor() { super('Resolve the Git merge conflicts before reviewing changes.'); }
}
export async function missingAtRef(file: GitFile, ref: string): Promise<boolean> {
  if (ref === 'HEAD') {
    // An unborn HEAD has a symbolic branch name but no matching ref yet.
    const head = await git(file, ['symbolic-ref', '-q', 'HEAD']).catch(() => undefined);
    if (head) {
      try { await git(file, ['show-ref', '--verify', '--quiet', head.trimEnd()]); }
      catch (error) {
        if (error instanceof Error && 'code' in error && error.code === 1) return true;
        throw error;
      }
    }
  }
  return !await git(file, ['ls-tree', '-z', ref, '--', file.relative]);
}

export async function assertNoConflicts(file: GitFile): Promise<void> {
  if (await git(file, ['ls-files', '--unmerged', '-z'])) throw new ReviewConflictError();
}

interface ReviewIndex { text: string; mode: string; bom: boolean; oid?: string }

async function blobText(file: GitFile, oid: string) {
  const blob = await gitBytes(file, ['cat-file', 'blob', oid]);
  if (blob.length > MAX_BYTES) throw new Error('The review base exceeds 1 MB.');
  if (blob.includes(0)) throw new Error('Git review requires a UTF-8 text file.');
  const bom = blob.length >= 3 && blob[0] === 0xef && blob[1] === 0xbb && blob[2] === 0xbf;
  return { text: new TextDecoder('utf-8', { fatal: true }).decode(blob), bom };
}

export async function readReviewIndex(file: GitFile): Promise<ReviewIndex> {
  const [entry] = await Promise.all([
    git(file, ['ls-files', '--stage', '-z', '--', file.relative]), assertNoConflicts(file),
  ]);
  if (!entry) return { text: '', mode: '100644', bom: false };
  const meta = /^(100644|100755) ([0-9a-f]{40,64}) 0\t/.exec(entry);
  if (!meta || entry.indexOf('\0') !== entry.length - 1) throw new Error('Git review requires a regular file.');
  return { ...await blobText(file, meta[2]), oid: meta[2], mode: meta[1] };
}

export const readSavedText = async (uri: vscode.Uri) => new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));

export async function readHistoricalBase(file: GitFile, uri: vscode.Uri, ref: string): Promise<string | undefined> {
  let text: string;
  try { text = await file.repo.show(ref, uri.fsPath); }
  catch (error) {
    if (await missingAtRef(file, ref)) return undefined;
    throw error;
  }
  // Git show can produce empty output for an absent path containing wildcard characters.
  if (!text && await missingAtRef(file, ref)) return undefined;
  return text.replace(/^\uFEFF/, '');
}

type BaseContent = Pick<Extract<HostMessage, { type: 'changesBase' }>, 'text' | 'head' | 'unavailable' | 'error' | 'blocked'>;
function unavailableBase(label: string, reason: string): BaseContent {
  return { text: null, unavailable: { label, detail: reason + ' No changes are shown.' } };
}

export function unreadableChangesBase(): BaseContent {
  const reason = 'Could not read the selected base.';
  return { ...unavailableBase('Base unavailable', reason), error: reason };
}

interface BaseSelection { source: ChangesSource; ref: string; headRef?: string; cached?: string; gitAvailable: boolean }
export async function readChangesBase(file: GitFile | undefined, uri: vscode.Uri, selection: BaseSelection): Promise<BaseContent> {
  const { source, ref, cached, gitAvailable } = selection;
  if (!file) return gitAvailable || uri.scheme === 'untitled'
    ? unavailableBase('Not in Git', 'This document is outside a Git repository.')
    : unavailableBase('Git unavailable', 'Git is unavailable for this document.');
  try {
    // Include ignored files and intent-to-add, and keep this background read from refreshing the index on disk.
    const status = await git(file, ['--no-optional-locks', 'status', '--porcelain=v1', '-z',
      '--untracked-files=all', '--ignored', '--no-renames', '--', file.relative]);
    if (status.startsWith('!!')) return unavailableBase('Ignored', 'Git ignores this file.');
    if (status.startsWith('??') || status.startsWith(' A'))
      return unavailableBase('Untracked', 'Git has no staged or committed version of this file.');

    let text = cached;
    let head: string | undefined;
    if (source === 'branch') {
      if (!selection.headRef || !validCommit(selection.headRef)) return unreadableChangesBase();
      if (!ref)
        return unavailableBase('Base unavailable', 'There is no common ancestor with the selected branch.');
      if (!validCommit(ref)) return unreadableChangesBase();
      head = await readHistoricalBase(file, uri, selection.headRef);
      text = head === undefined ? undefined : cached ?? await readHistoricalBase(file, uri, ref) ?? '';
    } else if (text === undefined) {
      if (source === 'save') {
        if ((await vscode.workspace.fs.stat(uri)).size > MAX_BYTES)
          return { ...unavailableBase('Base unavailable', 'The saved version exceeds 1 MB.'), error: 'Base exceeds 1 MB.' };
        text = await readSavedText(uri);
      } else if (source === 'staged') {
        const index = await readReviewIndex(file);
        if (index.oid) text = index.text;
      } else text = await readHistoricalBase(file, uri, ref);
    }

    if (text === undefined) {
      if (status.startsWith('A') && (source === 'head' || source === 'branch' || source === 'commit'))
        return unavailableBase('New file · staged', 'This file is staged and has no version in the selected commit.');
      return unavailableBase('No base version', 'This file has no version in the selected changes source.');
    }
    if (Buffer.byteLength(text) > MAX_BYTES || (head !== undefined && Buffer.byteLength(head) > MAX_BYTES))
      return { ...unavailableBase('Base unavailable', 'The selected base exceeds 1 MB.'), error: 'Base exceeds 1 MB.' };
    return head === undefined ? { text } : { text, head };
  } catch (error) {
    if (error instanceof ReviewConflictError)
      return { ...unavailableBase('Merge conflicts', error.message), error: error.message, blocked: error.message };
    return unreadableChangesBase();
  }
}

const lf = (s: string) => s.replace(/\r\n/g, '\n');

const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];

/** Project replacements and insertions onto distinct slots so adjacent staged edits can coexist. */
function slots(base: string[], side: string[]) {
  // Even slots are gaps before/between/after lines. Odd slots own one original line.
  const result = Array<string>(2 * base.length + 1).fill('');
  let next = 0;
  for (const pair of align(base, side)) {
    if (pair.original === undefined) result[2 * next] += side[pair.modified!];
    else {
      next = pair.original + 1;
      if (pair.modified !== undefined) result[2 * pair.original + 1] = side[pair.modified];
    }
  }
  return result;
}

function mergeSelection(index: string, base: string, selection: string) {
  if (index === base || index === selection) return selection;
  if (selection === base) return index;
  const before = lines(base);
  const staged = slots(before, lines(index)), chosen = slots(before, lines(selection));
  const overlap = 'This change overlaps staged edits. Choose Staged as the changes source and review it again.';
  const merged = chosen.map((value, i) => {
    const original = i % 2 ? before[(i - 1) / 2] : '';
    if (value === original) return staged[i];
    if (staged[i] === original || staged[i] === value) return value;
    throw new Error(overlap);
  }).filter(Boolean);
  // Dropping the trailing newline conflicts with a staged insertion at the former EOF.
  if (merged.slice(0, -1).some(part => !part.endsWith('\n'))) throw new Error(overlap);
  return merged.join('');
}

/** Equal lines keep the index's actual bytes. Inserted lines follow the editor, then Git's clean rules. */
function workingBytes(index: string, merged: string, eol: string) {
  if (eol === '\n' && !index.includes('\r\n')) return merged;
  const before = lines(index), after = lines(merged);
  return align(before.map(lf), after).map(pair => {
    if (pair.kind === 'equal') return before[pair.original!];
    return pair.modified === undefined ? '' : after[pair.modified].replace(/\n$/, eol);
  }).join('');
}

async function newFileMode(file: GitFile) {
  if (await git(file, ['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', file.relative]))
    throw new Error('Git ignores this file. Update the ignore rule to stage it.');
  const target = path.join(file.repo.rootUri.fsPath, file.relative);
  const dir = await realpath(path.dirname(target));
  const root = await realpath(file.repo.rootUri.fsPath);
  if (path.relative(root, dir) !== path.dirname(file.relative).replace(/^\.$/, ''))
    throw new Error('Git review requires a file inside the repository.');
  const stat = await lstat(target);
  if (!stat.isFile()) throw new Error('Git review requires a regular file.');
  return process.platform !== 'win32' && (stat.mode & 0o100) ? '100755' : '100644';
}

export async function stageReview(file: GitFile, base: string, selected: string, current: () => boolean,
  eol: '\n' | '\r\n', indexBase: boolean, newFileBom = false): Promise<void> {
  const index = await readReviewIndex(file);
  const stale = 'The document or Git index changed. Review the refreshed change and try again.';
  if (indexBase && (!index.oid || lf(index.text) !== lf(base))) throw new Error(stale);
  const relative = file.relative.split(path.sep).join('/');
  const mode = index.oid ? index.mode : await newFileMode(file);
  const merged = mergeSelection(lf(index.text), lf(base), lf(selected));
  if (merged === lf(index.text)) return;
  if (!current()) throw new Error(stale);
  const bom = index.oid ? index.bom : newFileBom;
  const desired = (bom ? '\ufeff' : '') + workingBytes(index.text, merged, eol);
  const oid = (await git(file, ['hash-object', '-w', '--path=' + relative, '--stdin'], desired)).trim();
  if (oid === index.oid) return;
  const preimage = index.oid ?? '0'.repeat(oid.length);
  const quote = (s: string) => '"' + s.replace(/[\x00-\x1f"\\\x7f]/g, c =>
    '\\' + c.charCodeAt(0).toString(8).padStart(3, '0')) + '"';
  // A full-index binary patch uses the stored postimage and verifies the entire preimage
  // under Git's lock. A stale zero-context text patch could relocate to another paragraph.
  const patch = 'diff --git ' + quote('a/' + relative) + ' ' + quote('b/' + relative) + '\n' +
    (index.oid ? '' : 'new file mode ' + mode + '\n') +
    'index ' + preimage + '..' + oid + (index.oid ? ' ' + mode : '') + '\nBinary files ' +
    (index.oid ? quote('a/' + relative) : '/dev/null') + ' and ' + quote('b/' + relative) + ' differ\n';
  await assertNoConflicts(file);
  if (!current()) throw new Error(stale);
  try { await git(file, ['apply', '--cached', '--binary', '--whitespace=nowarn', '-'], patch); }
  catch { throw new Error(stale); }
}
