// Local branch discovery, repository-scoped target preferences and merge-base resolution.
import type { Memento } from 'vscode';
import type { ChangesSourceOption, WebviewMessage } from '../protocol';
import { git, type GitFile, validCommit } from './changesGit';

const local = 'refs/heads/';
const remote = 'refs/remotes/';
const origin = remote + 'origin/';
const key = (file: GitFile) => 'mdEditor.changes.branch.' + file.repo.rootUri.toString();

function validName(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1024 && value !== 'HEAD' &&
    !value.startsWith('-') && !/[\x00-\x20\x7f~^:?*\[\\]/.test(value) && !value.includes('..') &&
    !value.includes('@{') && !value.endsWith('.') && value !== '@' &&
    value.split('/').every(part => part && !part.startsWith('.') && !part.endsWith('.lock'));
}

export async function branchRefs(file: GitFile) {
  const output = await git(file, ['for-each-ref', '--format=%(refname)%00%(symref)', '--', local, remote]);
  const refs = new Map<string, string>();
  let originDefault: string | undefined;
  for (const row of output.split('\n')) {
    const [ref, symbolic] = row.split('\0');
    if (ref === origin + 'HEAD' && symbolic?.startsWith(origin)) originDefault = symbolic.slice(origin.length);
    const name = ref.slice(ref.startsWith(local) ? local.length : remote.length);
    if (!symbolic && validName(name) && !refs.has(name)) refs.set(name, ref);
  }
  return { refs, originDefault };
}

type BranchRefs = Awaited<ReturnType<typeof branchRefs>>;

export async function listBranches(file: GitFile): Promise<string[]> {
  return [...(await branchRefs(file)).refs.keys()];
}

function resolve(refs: Map<string, string>, name: unknown) {
  if (!validName(name)) return;
  if (refs.has(name)) return name;
  if (refs.has('origin/' + name)) return 'origin/' + name;
}

export async function branchOption(file: GitFile, state?: Memento, branches?: BranchRefs): Promise<ChangesSourceOption | undefined> {
  const { refs, originDefault } = branches ?? await branchRefs(file);
  const target = resolve(refs, state?.get(key(file))) ?? resolve(refs, 'develop') ??
    resolve(refs, originDefault) ?? resolve(refs, 'main') ?? resolve(refs, 'master');
  if (target) return { source: 'branch', target, label: 'Branch · ' + target,
    detail: 'Your branch since ' + target + ', plus uncommitted work' };
}

export async function rememberBranch(file: GitFile, state: Memento | undefined, target: string) {
  if (!state || !validName(target)) return false;
  const name = resolve((await branchRefs(file)).refs, target);
  if (!name) return false;
  await state.update(key(file), name);
  return true;
}

export async function mergeBase(file: GitFile, target: string, head = 'HEAD', branches?: BranchRefs): Promise<string | undefined> {
  if (!validName(target) || (head !== 'HEAD' && !validCommit(head))) return;
  const { refs } = branches ?? await branchRefs(file);
  const name = resolve(refs, target);
  if (!name) throw new Error('The selected branch is unavailable.');
  try {
    const hash = (await git(file, ['merge-base', '--', head, refs.get(name)!])).trimEnd();
    if (!validCommit(hash)) throw new Error('Git returned an invalid merge base.');
    return hash;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 1) return;
    throw error;
  }
}

/** Pin both reads to one HEAD, even when the Git extension's state lags a checkout. */
export async function branchSnapshot(file: GitFile, target: string, branches: BranchRefs) {
  const head = (await git(file, ['rev-parse', '--verify', 'HEAD'])).trimEnd();
  if (!validCommit(head)) throw new Error('Git returned an invalid HEAD.');
  return { head, base: await mergeBase(file, target, head, branches) };
}

export function isSourcePick(input: unknown): input is Extract<WebviewMessage, { type: 'changesPickSource' }> {
  if (!input || typeof input !== 'object') return false;
  const m = input as Record<string, unknown>;
  return m.type === 'changesPickSource' && ['save', 'staged', 'head', 'branch', 'commit'].some(s => s === m.source) &&
    (m.commit === undefined || typeof m.commit === 'string' && validCommit(m.commit)) &&
    (m.target === undefined || validName(m.target));
}
