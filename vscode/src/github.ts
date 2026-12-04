// GitHub for LazySpec: GraphQL through the GitHub account the user is signed in with in VS Code (Accounts - nothing
// to install), or the GitHub CLI (gh) when there is no such session. The repository is origin's. Pushing goes through
// VS Code's own Git (its sign-in and credentials), so git never has to ask for a password it can't be given.

import * as cp from 'child_process';
import * as vscode from 'vscode';
import { parsePr, PR_QUERY, PrState, repoOf } from './feedback';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function git(root: string, args: string[]): string {
  const r = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 30000 });
  return r.status === 0 ? (r.stdout || '').trim() : '';
}
/** The repository's top folder (thread paths are from there). */
export function gitTop(root: string): string { return git(root, ['rev-parse', '--show-toplevel']) || root; }
/** owner/repo of origin; null: not a GitHub repository. */
export function originRepo(root: string) { return repoOf(git(root, ['remote', 'get-url', 'origin'])); }

/** A token from VS Code's GitHub sign-in: asked for when `ask` (a click), else only when already given. */
async function token(ask: boolean): Promise<string> {
  try {
    const s = await vscode.authentication.getSession('github', ['repo'], ask ? { createIfNone: true } : { silent: true });
    return s?.accessToken || '';
  } catch { return ''; }
}
function viaGh(body: string): Promise<Any> {
  return new Promise((resolve, reject) => {
    const child = cp.spawn('gh', ['api', 'graphql', '--input', '-'], { windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', b => { out += b; });
    child.stderr.on('data', b => { err += b; });
    child.on('error', e => reject(new Error(`no GitHub sign-in in VS Code, and gh: ${e.message}`)));
    child.on('close', code => {
      try { const j = JSON.parse(out || '{}'); if (code === 0 || j.data) { resolve(j); return; } } catch { /* below */ }
      reject(new Error((err || out || `gh ended with ${code}`).trim()));
    });
    child.stdin.end(body);
  });
}
/** A GraphQL call; `ask`: the user clicked, so VS Code may ask them to sign in to GitHub. */
export async function graphql(query: string, variables: Any, ask = false): Promise<Any> {
  const body = JSON.stringify({ query, variables });
  const t = await token(ask);
  let j: Any;
  if (t) {
    const r = await fetch('https://api.github.com/graphql', { method: 'POST', body, headers: { Authorization: `bearer ${t}`, 'Content-Type': 'application/json', 'User-Agent': 'LazySpec' } });
    j = await r.json() as Any;
    if (!r.ok && !j.data) { throw new Error(j.message || `GitHub answered ${r.status}`); }
  } else { j = await viaGh(body); }
  if (j.errors?.length && !j.data) { throw new Error(j.errors.map((e: Any) => e.message).join('; ')); }
  if (j.errors?.length) { throw new Error(j.errors.map((e: Any) => e.message).join('; ')); }
  return j.data;
}
/** The pull request of a branch, with its reviews and comments; null: none (or not GitHub). */
export async function prOf(root: string, branch: string, ask = false): Promise<PrState | null> {
  // Tests and screenshots: a recorded GraphQL answer instead of GitHub.
  if (process.env.LAZYSPEC_PR_FIXTURE) { return parsePr(JSON.parse(require('fs').readFileSync(process.env.LAZYSPEC_PR_FIXTURE, 'utf8'))); }
  const r = originRepo(root);
  if (!r) { return null; }
  return parsePr(await graphql(PR_QUERY, { o: r.owner, r: r.repo, b: branch }, ask));
}

// --- VS Code's Git: push with its credentials ---
interface GitRepo { rootUri: vscode.Uri; push(remote?: string, name?: string, setUpstream?: boolean): Promise<void>; status(): Promise<void> }
interface GitApi { getRepository(uri: vscode.Uri): GitRepo | null }
/** Push the branch with VS Code's Git (its sign-in); false: no such Git here (then the caller uses git itself). */
export async function pushWithVsCode(root: string, branch: string): Promise<boolean> {
  const ext = vscode.extensions.getExtension<{ getAPI(v: 1): GitApi }>('vscode.git');
  if (!ext) { return false; }
  const api = (ext.isActive ? ext.exports : await ext.activate()).getAPI(1);
  const repo = api.getRepository(vscode.Uri.file(root));
  if (!repo) { return false; }
  await repo.status();
  await repo.push('origin', branch, true);
  return true;
}
