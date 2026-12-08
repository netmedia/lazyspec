// Local Git API access and bounded, read-only blame/history subprocesses for track changes.
import * as vscode from 'vscode';
import { execFile } from 'node:child_process';
import path from 'node:path';
import type { LineAuthor } from '../protocol';

interface Repository {
  rootUri: vscode.Uri;
  state: { HEAD?: { commit?: string }; onDidChange: vscode.Event<void> };
  show(ref: string, file: string): Promise<string>;
}
export interface GitApi {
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

export function gitFile(api: GitApi | undefined, uri: vscode.Uri) {
  let repo: Repository | null | undefined;
  try { repo = api?.getRepository(uri); } catch { return; }
  if (!repo) return;
  const relative = path.relative(repo.rootUri.fsPath, uri.fsPath);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) return;
  return { repo, relative };
}
type GitFile = NonNullable<ReturnType<typeof gitFile>>;

/** Custom editors are not visibleTextEditors, so Git does not discover their parent folders. */
export async function discoverGitRepository(api: GitApi, uri: vscode.Uri): Promise<void> {
  try { await api.openRepository(vscode.Uri.joinPath(uri, '..')); }
  catch { /* No accessible repository; use the saved file as the base. */ }
}

function git(file: GitFile, args: string[], input?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['--literal-pathspecs', ...args], {
      cwd: file.repo.rootUri.fsPath, timeout: 5000, maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout) => error ? reject(error) : resolve(stdout));
    child.stdin?.on('error', () => {});
    child.stdin?.end(input);
  });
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
