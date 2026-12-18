// Review and send: what changed in a change (or a group's changes) since the last commit, on one page - each piece
// before and after, to keep or undo - and Send for review: a branch, a commit and a pull request in one click (no
// commands). Then the review comes back here: the pull request's state (open, merged = accepted, closed = fix and
// send again), the verdict, every comment - each line comment next to the item it is on, to answer in the spec, move to
// the open questions, fix with the agent, reply and resolve - and a message for whatever is new, also when Details
// isn't open (a check every two minutes on the pull requests sent from here).

import * as cp from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { agentTask } from './agent';
import { askText } from './ask';
import { allPrompt, COMMENT, CREATE, MERGE, newEvents, PrState, readReplies, REOPEN, REPLY, REPO_QUERY, REQUEST, RESOLVE, Seen, seenOf, Thread, threadItem, threadLine, threadPrompt, USER_QUERY } from './feedback';
import { gitTop, graphql, originRepo, prOf, pushWithVsCode } from './github';
import { Change, itemTitle, Project, readText } from './model';
import { relPath, slug, undoFile, undoFiles, undoHunk, undoRows, UndoFile } from './ops';
import { BASE_CSS, esc, icon } from './ui';

export interface ReviewTarget { project: Project; changes: Change[]; title: string; key: string }
interface Sent { branch: string; base: string; title: string }
interface Watched { root: string; key: string; title: string; branch: string }

let memento: vscode.Memento;
let onChange: () => void = () => { /* set by init */ };
let output: vscode.OutputChannel;
let findTarget: (w: Watched) => ReviewTarget | undefined = () => undefined;
let reloadAll: () => void = () => { /* set by init */ };
let staleOf: (t: ReviewTarget) => string[] = () => [];
/** The changes of a target that are out of date (their titles), set by the extension. */
export function setStaleCheck(fn: (t: ReviewTarget) => string[]) { staleOf = fn; }
export function initReview(m: vscode.Memento, changed: () => void, out: vscode.OutputChannel, find: (w: Watched) => ReviewTarget | undefined, reload: () => void): vscode.Disposable {
  memento = m; onChange = changed; output = out; findTarget = find; reloadAll = reload;
  // The pull requests sent from here, checked every two minutes (and soon after the start).
  const first = setTimeout(() => void checkAll(), 15000);
  const timer = setInterval(() => void checkAll(), 120000);
  return { dispose: () => { clearTimeout(first); clearInterval(timer); } };
}

/** The files of these changes changed since the last commit (their sync notes too, which undoRows leaves out). */
/** How many files of these changes changed since the last commit: git status alone (Details shows it). */
export function changedFileCount(t: ReviewTarget): number {
  const dirs = t.changes.map(c => relPath(t.project.root, c.dir) + '/');
  return (undoFiles(t.project.root) || []).filter(f => dirs.some(d => f.rel.startsWith(d))).length;
}
export function changedFiles(t: ReviewTarget): UndoFile[] {
  const dirs = t.changes.map(c => relPath(t.project.root, c.dir) + '/');
  return (undoRows(t.project.root) || []).filter(f => dirs.some(d => f.rel.startsWith(d)));
}
function sentKey(t: { project: Project; key: string } | Watched) { return `lazyspec.review:${'project' in t ? t.project.root : t.root}:${t.key}`; }
function sent(t: ReviewTarget): Sent | undefined { return memento?.get<Sent>(sentKey(t)); }
export function branchOf(t: ReviewTarget): string { return sent(t)?.branch || `spec/${slug(t.key.replace(/^change:/, '').replace(/^group:/, 'group-'))}`; }
const WATCHED = 'lazyspec.review.watched';
function watched(): Watched[] { return memento?.get<Watched[]>(WATCHED) || []; }
async function watch(w: Watched) { await memento.update(WATCHED, [...watched().filter(x => !(x.root === w.root && x.key === w.key)), w]); }
async function unwatch(root: string, key: string) { await memento.update(WATCHED, watched().filter(x => !(x.root === root && x.key === key))); }

const quietEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
function run(root: string, cmd: string, args: string[]): { code: number; out: string; err: string } {
  const r = cp.spawnSync(cmd, args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000, env: quietEnv });
  return { code: r.status ?? -1, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() || (r.error ? r.error.message : '') };
}
function runAsync(root: string, cmd: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  return new Promise(resolve => {
    cp.execFile(cmd, args, { cwd: root, windowsHide: true, timeout: 180000, env: quietEnv, maxBuffer: 16 * 1024 * 1024 }, (e, stdout, stderr) => {
      const code = e ? (typeof (e as { code?: unknown }).code === 'number' ? (e as { code: number }).code : -1) : 0;
      resolve({ code, out: String(stdout || '').trim(), err: String(stderr || '').trim() || (e && code === -1 ? e.message : '') });
    });
  });
}
/** Work saved on the review branch but not on GitHub yet (a push that failed): the branch, and how many commits. */
export function unsent(t: ReviewTarget): { branch: string; ahead: number } | null {
  const root = t.project.root;
  const branch = branchOf(t);
  if (run(root, 'git', ['rev-parse', '--abbrev-ref', 'HEAD']).out !== branch) { return null; }
  const up = run(root, 'git', ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]).code === 0;
  const base = sent(t)?.base || (run(root, 'git', ['rev-parse', '--verify', '--quiet', 'origin/develop']).code === 0 ? 'develop' : 'main');
  const ahead = Number(run(root, 'git', ['rev-list', '--count', `${up ? `origin/${branch}` : `origin/${base}`}..HEAD`]).out) || 0;
  return ahead ? { branch, ahead } : null;
}

// --- the pull request: cached, fetched in the background, Details told when it changes ---
const prs = new Map<string, { at: number; pr: PrState | null }>();
const prKey = (root: string, branch: string) => `${root}|${branch}`;
/** The branch's pull request as last fetched (a fetch started when that is older than a minute). */
export function prState(t: ReviewTarget): PrState | null {
  const branch = branchOf(t);
  const k = prKey(t.project.root, branch);
  const c = prs.get(k);
  if (!c || Date.now() - c.at > 60000) {
    prs.set(k, { at: Date.now(), pr: c?.pr ?? null });
    void prOf(t.project.root, branch).then(pr => setPr(k, pr), () => { /* not signed in, no gh: nothing to show */ });
  }
  return prs.get(k)?.pr ?? null;
}
function setPr(k: string, pr: PrState | null) {
  const before = JSON.stringify(prs.get(k)?.pr ?? null);
  prs.set(k, { at: Date.now(), pr });
  if (JSON.stringify(pr) !== before) { onChange(); ReviewPanel.refreshAll(t => t); }
}
async function fetchPr(t: ReviewTarget, ask: boolean): Promise<PrState | null> {
  const pr = await prOf(t.project.root, branchOf(t), ask);
  setPr(prKey(t.project.root, branchOf(t)), pr);
  return pr;
}
/** The check: each pull request sent from here - what is new since it was last seen, as messages. */
async function checkAll() {
  for (const w of watched()) {
    let pr: PrState | null;
    try { pr = await prOf(w.root, w.branch); } catch { continue; }
    if (!pr) { continue; }
    setPr(prKey(w.root, w.branch), pr);
    const seenKey = `lazyspec.review.seen:${w.root}|${w.branch}`;
    const before = memento.get<Seen>(seenKey);
    const events = newEvents(before, pr, w.title);
    await memento.update(seenKey, seenOf(pr));
    if (!events.length) { continue; }
    const text = events.length <= 2 ? events.join(' ') : `${events.slice(0, 2).join(' ')} (+${events.length - 2} more)`;
    const show = pr.state === 'MERGED' ? 'Show' : 'See the Feedback';
    void vscode.window.showInformationMessage(text, show, 'Open on GitHub').then(pick => {
      const t = findTarget(w);
      if (pick === show && t) { ReviewPanel.show(t, reloadAll); }
      if (pick === 'Open on GitHub') { void vscode.env.openExternal(vscode.Uri.parse(pr!.url)); }
    });
  }
}

/** Send for review: a branch (from develop or main; kept when already on it), the changes' folders committed, pushed
 *  with VS Code's Git (its sign-in), a pull request opened - or the open one updated, a closed one opened again. */
export async function sendForReview(t: ReviewTarget, branch: string, title: string, body: string, log: (s: string) => void): Promise<boolean> {
  const root = t.project.root;
  const fail = (what: string, why: string) => {
    log(`  Stopped: ${why}`);
    void vscode.window.showErrorMessage(`Send for review stopped at "${what}": ${why.split('\n')[0]}`, 'Show Output').then(pk => { if (pk) { output.show(true); } });
    return false;
  };
  const step = async (what: string, cmd: string, args: string[]) => {
    log(`${what}...`);
    const r = await runAsync(root, cmd, args);
    output.appendLine(`> ${cmd} ${args.join(' ')}\n${[r.out, r.err].filter(x => x).join('\n')}`);
    if (r.code !== 0) { fail(what, r.err || r.out || `${cmd} ended with ${r.code}`); }
    return r;
  };
  const cur = run(root, 'git', ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  if (!cur) { return fail('Starting', 'not a git repository (or git is not installed)'); }
  if (!originRepo(root)) { return fail('Starting', "origin isn't a GitHub repository"); }
  const integration = ['develop', 'main', 'master'];
  let base = sent(t)?.base || '';
  if (!base) { base = integration.includes(cur) ? cur : run(root, 'git', ['rev-parse', '--verify', '--quiet', 'origin/develop']).code === 0 ? 'develop' : 'main'; }
  if (cur !== branch) {
    const exists = run(root, 'git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).code === 0;
    if ((await step(exists ? `Switching to ${branch}` : `New branch ${branch}`, 'git', exists ? ['switch', branch] : ['switch', '-c', branch])).code !== 0) { return false; }
  }
  const dirs = t.changes.map(c => relPath(root, c.dir));
  if ((await step('Taking the changes', 'git', ['add', '-A', '--', ...dirs])).code !== 0) { return false; }
  if (run(root, 'git', ['diff', '--cached', '--quiet', '--', ...dirs]).code === 0) { log('  nothing new to save'); }
  else if ((await step('Saving them (commit)', 'git', ['commit', '-m', title, ...(body.trim() ? ['-m', body.trim()] : []), '--', ...dirs])).code !== 0) { return false; }
  log('Sending them to GitHub (push)...');
  try {
    if (!(await pushWithVsCode(root, branch)) && (await step('Sending them to GitHub (git push)', 'git', ['push', '-u', 'origin', branch])).code !== 0) { return false; }
  } catch (e) { return fail('Sending them to GitHub (push)', (e as Error).message); }
  await memento.update(sentKey(t), { branch, base, title: t.title } as Sent);
  await watch({ root, key: t.key, title: t.title, branch });
  let pr: PrState | null;
  try { pr = await prOf(root, branch, true); } catch (e) { return fail('Finding its pull request', (e as Error).message); }
  try {
    if (pr && pr.state === 'CLOSED') { log('Opening the closed pull request again...'); await graphql(REOPEN, { p: pr.id }, true); }
    else if (pr && pr.state === 'OPEN') { log('The pull request was open: updated with this.'); }
    else {
      log(`Opening the pull request to ${base}...`);
      const r = originRepo(root)!;
      const repoId = (await graphql(REPO_QUERY, { o: r.owner, r: r.repo }, true)).repository.id;
      await graphql(CREATE, { r: repoId, base, head: branch, t: title, b: body.trim() || title }, true);
    }
    pr = await fetchPr(t, true);
  } catch (e) { return fail('The pull request', (e as Error).message); }
  if (pr) { await memento.update(`lazyspec.review.seen:${root}|${branch}`, seenOf(pr)); }
  log(pr ? `Done: ${pr.url}` : 'Done.');
  if (pr) { void vscode.env.openExternal(vscode.Uri.parse(pr.url)); }
  onChange();
  return true;
}

/** After the merge: back to the integration branch, up to date, the review branch removed. */
/** Still on the review branch (so Done has something to do). */
export function onReviewBranch(t: ReviewTarget): boolean {
  return run(t.project.root, 'git', ['rev-parse', '--abbrev-ref', 'HEAD']).out === branchOf(t);
}
export async function finishReview(t: ReviewTarget) {
  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `${t.title}: back to develop` }, progress => finishSteps(t, s => progress.report({ message: s })));
}
async function finishSteps(t: ReviewTarget, step: (s: string) => void) {
  const s = sent(t) || { branch: branchOf(t), base: run(t.project.root, 'git', ['rev-parse', '--verify', '--quiet', 'origin/develop']).code === 0 ? 'develop' : 'main', title: t.title };
  const root = t.project.root;
  const what: Record<string, string> = { switch: `switching to ${s.base}`, pull: 'getting the merged work (pull)', branch: `removing ${s.branch}` };
  for (const args of [['switch', s.base], ['pull'], ['branch', '-d', s.branch]]) {
    step(what[args[0]]);
    const r = await runAsync(root, 'git', args);
    output.appendLine(`> git ${args.join(' ')}\n${[r.out, r.err].filter(x => x).join('\n')}`);
    if (r.code !== 0) { void vscode.window.showWarningMessage(`git ${args.join(' ')}: ${r.err || r.out}`, 'Show Output').then(p => { if (p) { output.show(true); } }); return; }
  }
  await memento.update(sentKey(t), undefined);
  await unwatch(root, t.key);
  prs.delete(prKey(root, s.branch));
  void vscode.window.showInformationMessage(`${t.title}: merged - back on ${s.base}, up to date.`);
  onChange();
}

// --- the page ---------------------------------------------------------------------------------------------------

export class ReviewPanel {
  private static panels = new Map<string, ReviewPanel>();
  private log: string[] = [];
  private files: UndoFile[] = [];
  private threads: Thread[] = [];
  private replies: Record<string, string> = {};
  private constructor(private t: ReviewTarget, private readonly panel: vscode.WebviewPanel, private readonly reload: () => void) {
    panel.onDidDispose(() => ReviewPanel.panels.delete(this.id));
    panel.webview.onDidReceiveMessage(m => this.onMessage(m));
  }
  private get id() { return `${this.t.project.root}|${this.t.key}`; }
  private get repliesFile() { return path.join(this.t.project.root, '.lazyspec', 'prompts', `review-${slug(this.t.key)}.replies.json`); }
  static show(t: ReviewTarget, reload: () => void, focus: 'send' | 'feedback' | '' = '') {
    const id = `${t.project.root}|${t.key}`;
    let p = ReviewPanel.panels.get(id);
    if (!p) {
      const panel = vscode.window.createWebviewPanel('lazyspec.review', `Review: ${t.title}`, vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
      p = new ReviewPanel(t, panel, reload);
      ReviewPanel.panels.set(id, p);
    } else { p.t = t; p.panel.reveal(); }
    p.render(focus);
    void fetchPr(t, false).catch(() => undefined);
  }
  static refreshAll(find: (t: ReviewTarget) => ReviewTarget | null) {
    for (const p of ReviewPanel.panels.values()) { const n = find(p.t); if (n) { p.t = n; p.render(); } }
  }

  private change(): Change | undefined { return this.t.changes.length === 1 ? this.t.changes[0] : undefined; }
  private place(th: Thread) {
    const top = gitTop(this.t.project.root);
    const { file, entry } = threadItem(this.t.project, top, th);
    const where = entry ? `${entry.kind === 'req' ? 'Requirement' : entry.kind === 'scn' ? 'Scenario' : entry.kind === 'task' ? 'Task' : 'Section'}: ${entry.text}` : '';
    return { file, entry, where, line: fs.existsSync(file) ? threadLine(file, th.line) : '' };
  }
  private changeOf(file: string): Change | undefined { return this.t.changes.find(c => path.resolve(file).toLowerCase().startsWith(path.resolve(c.dir).toLowerCase() + path.sep)) || this.change(); }

  private async onMessage(m: { cmd: string; f?: number; h?: number; th?: string; branch?: string; title?: string; body?: string }) {
    const f = m.f !== undefined ? this.files[m.f] : undefined;
    const th = m.th ? this.threads.find(x => x.id === m.th) : undefined;
    const root = this.t.project.root;
    const pr = prState(this.t);
    const guard = async (what: string, fn: () => Promise<unknown>) => {
      try { await fn(); } catch (e) { void vscode.window.showErrorMessage(`${what}: ${(e as Error).message}`); }
      await fetchPr(this.t, false).catch(() => undefined);
      this.render();
    };
    switch (m.cmd) {
      case 'open': if (f) { await vscode.commands.executeCommand('lazyspec.openFile', path.join(root, f.rel)); } break;
      case 'diff': if (f) { await vscode.commands.executeCommand('git.openChange', vscode.Uri.file(path.join(root, f.rel))); } break;
      case 'undoPiece': if (f && m.h !== undefined && f.hunks[m.h]) { undoHunk(root, f.hunks[m.h]); this.reload(); this.render(); } break;
      case 'undoFile': if (f) {
        const ok = await vscode.window.showWarningMessage(`Undo every change in ${f.rel} since the last commit?`, { modal: true }, 'Undo');
        if (ok) { undoFile(root, f); this.reload(); this.render(); }
      } break;
      case 'refresh': await fetchPr(this.t, true).catch(e => vscode.window.showErrorMessage(`GitHub: ${(e as Error).message}`)); this.render(); break;
      case 'send': {
        this.log = [];
        const add = (s: string) => { this.log.push(s); void this.panel.webview.postMessage({ log: this.log.join('\n') }); };
        const ok = await sendForReview(this.t, (m.branch || '').trim() || branchOf(this.t), (m.title || '').trim() || `docs: ${this.t.title}`, m.body || '', add);
        if (ok) { this.reload(); }
        this.render();
      } break;
      case 'pr': if (pr) { void vscode.env.openExternal(vscode.Uri.parse(pr.url)); } break;
      case 'done': await finishReview(this.t); this.reload(); this.render(); break;
      case 'merge': if (pr) {
        const ok = await vscode.window.showWarningMessage(`Merge pull request #${pr.number} into its base?`, { modal: true }, 'Merge');
        if (ok) { await guard('Merge', () => graphql(MERGE, { p: pr.id }, true)); }
      } break;
      case 'again': if (pr) {
        const who = [...new Set(pr.reviews.filter(r => r.state === 'CHANGES_REQUESTED' && r.author !== pr.viewer).map(r => r.author))];
        await guard('Ask to look again', async () => {
          const ids = await Promise.all(who.map(async l => (await graphql(USER_QUERY, { l }, true)).user.id as string));
          if (ids.length) { await graphql(REQUEST, { p: pr.id, u: ids }, true); }
          void vscode.window.showInformationMessage(ids.length ? `Asked ${who.join(', ')} to look again.` : 'Nobody asked for changes.');
        });
      } break;
      case 'show': if (th) { const pl = this.place(th); await vscode.commands.executeCommand('lazyspec.openAt', pl.file, th.line, pl.line); } break;
      case 'answer': if (th) {
        const pl = this.place(th);
        if (pl.entry) { await vscode.commands.executeCommand('lazyspec.editEntry', pl.entry); } else { await vscode.commands.executeCommand('lazyspec.openAt', pl.file, th.line, pl.line); }
      } break;
      case 'question': if (th) {
        const pl = this.place(th);
        const c = this.changeOf(pl.file);
        if (!c) { break; }
        const q = path.join(c.dir, 'open-questions.md');
        const head = fs.existsSync(q) ? readText(q).replace(/\s*$/, '') : '# Open questions';
        const who = th.comments[0];
        const text = `${head}\n\n## ${(who?.body || 'Question').split('\n')[0].slice(0, 90)}\n\n${th.comments.map(n => `- **${n.author}** (PR #${pr?.number || ''}${pl.where ? `, ${pl.where}` : ''}): ${n.body.replace(/\n+/g, ' ')}`).join('\n')}\n- Answer: (the client)\n`;
        fs.writeFileSync(q, text, 'utf8');
        this.replies[th.id] = 'Added to the open questions - asking the client.';
        this.reload();
        await vscode.commands.executeCommand('lazyspec.openAt', q, 0, '');
        this.render('feedback');
      } break;
      case 'fix': if (th) {
        const pl = this.place(th);
        const c = this.changeOf(pl.file);
        if (c) { await agentTask(this.t.project, `Review feedback on ${itemTitle(c)}`, `review-${c.name}`, threadPrompt(c, th, pl.where, pl.line)); }
      } break;
      case 'fixAll': {
        const c = this.change() || this.t.changes[0];
        if (!c || !pr) { break; }
        const open = this.threads.filter(x => !x.resolved).map(x => { const pl = this.place(x); return { t: x, where: pl.where, line: pl.line }; });
        fs.mkdirSync(path.dirname(this.repliesFile), { recursive: true });
        try { fs.rmSync(this.repliesFile, { force: true }); } catch { /* none */ }
        await agentTask(this.t.project, `Review feedback on ${this.t.title}`, `review-all-${slug(this.t.key)}`, allPrompt(c, pr, open, relPath(root, this.repliesFile)));
      } break;
      case 'reply': if (th) {
        const v = await askText(`Reply to ${th.comments[0]?.author || 'the reviewer'}`, th.comments.map(n => `${n.author}: ${n.body}`).join('\n\n').slice(0, 600), { ok: 'Reply', value: this.replies[th.id] || '' });
        if (v?.trim()) { await guard('Reply', () => graphql(REPLY, { t: th.id, b: v.trim() }, true)); delete this.replies[th.id]; }
      } break;
      case 'resolve': if (th) { await guard('Resolve', () => graphql(RESOLVE, { t: th.id }, true)); } break;
      case 'postReplies': {
        const rs = { ...readReplies(this.repliesFile), ...this.replies };
        const open = this.threads.filter(x => !x.resolved && rs[x.id]);
        await guard('Post the replies', async () => {
          for (const x of open) { await graphql(REPLY, { t: x.id, b: rs[x.id] }, true); await graphql(RESOLVE, { t: x.id }, true); }
          this.replies = {};
          try { fs.rmSync(this.repliesFile, { force: true }); } catch { /* none */ }
          void vscode.window.showInformationMessage(`${open.length} repl${open.length === 1 ? 'y' : 'ies'} posted, the threads resolved.`);
        });
      } break;
      case 'comment': if (pr) {
        const v = await askText(`Comment on pull request #${pr.number}`, 'A comment for everyone on the pull request (not on a line).', { ok: 'Comment' });
        if (v?.trim()) { await guard('Comment', () => graphql(COMMENT, { p: pr.id, b: v.trim() }, true)); }
      } break;
    }
  }

  private feedbackHtml(pr: PrState): string {
    const st = pr.state === 'MERGED' ? `merged${pr.mergedBy ? ` by ${esc(pr.mergedBy)}` : ''} - accepted` : pr.state === 'CLOSED' ? `closed without merging${pr.closedBy ? ` by ${esc(pr.closedBy)}` : ''} - fix it, then Send for review: it opens again`
      : pr.decision === 'CHANGES_REQUESTED' ? 'changes requested' : pr.decision === 'APPROVED' ? 'approved' : 'waiting for review';
    const ck = pr.checks === 'pass' ? `${icon('pass', 'ok')}checks passed` : pr.checks === 'fail' ? `${icon('warning', 'warn')}checks failed` : pr.checks === 'pending' ? 'checks running' : '';
    const selfPr = pr.author === pr.viewer;
    const canMerge = pr.state === 'OPEN' && pr.decision !== 'CHANGES_REQUESTED' && (pr.decision === 'APPROVED' || selfPr);
    let h = `<div class="pr ${pr.state.toLowerCase()} ${pr.decision.toLowerCase()}"><b>Pull request #${pr.number}</b> <span>${st}</span> <span class="muted">${ck}</span><span class="grow"></span>`
      + `<button class="act label" data-cmd="refresh">${icon('refresh')}<span>Check now</span></button><button class="btn secondary" data-cmd="pr">Open on GitHub</button>`
      + (canMerge ? '<button class="btn" data-cmd="merge">Merge</button>' : '')
      + (pr.state === 'MERGED' && onReviewBranch(this.t) ? '<button class="btn" data-cmd="done">Done: back to develop</button>' : '')
      + (pr.state === 'MERGED' && !onReviewBranch(this.t) ? `<span class="muted">${icon('pass', 'ok')}done - on ${esc(run(this.t.project.root, 'git', ['rev-parse', '--abbrev-ref', 'HEAD']).out)}</span>` : '') + '</div>';
    // What was said: the reviews with a text and the general comments, then the line comments.
    const said = [...pr.reviews.filter(r => r.body).map(r => ({ ...r, tag: r.state === 'CHANGES_REQUESTED' ? 'asked for changes' : r.state === 'APPROVED' ? 'approved' : 'commented' })), ...pr.comments.map(c => ({ ...c, tag: 'commented' }))]
      .sort((a, b) => a.at.localeCompare(b.at));
    this.threads = pr.threads;
    const open = pr.threads.filter(t => !t.resolved), done = pr.threads.filter(t => t.resolved);
    const fromAgent = readReplies(this.repliesFile);
    if (!said.length && !pr.threads.length) { return h + '<p class="muted">No comments yet.</p>'; }
    h += `<section id="feedback"><div class="section-title h-accent">Feedback <span class="count">${open.length} open</span></div>`;
    for (const s of said) { h += `<div class="note"><b>${esc(s.author)}</b> <span class="muted">${esc(s.tag)} · ${esc(s.at.slice(0, 10))}</span><div class="body">${esc(s.body)}</div></div>`; }
    const threadHtml = (t: Thread) => {
      const pl = this.place(t);
      const rel = relPath(this.t.project.root, pl.file).replace(/^openspec\/changes\//, '');
      const reply = this.replies[t.id] || fromAgent[t.id] || '';
      return `<div class="thread${t.resolved ? ' resolved' : ''}"><div class="where">${icon('file')}<b>${esc(rel)}</b>${t.line ? ` <span class="muted">line ${t.line}</span>` : ''}${pl.where ? ` <span class="item">${esc(pl.where)}</span>` : ''}${t.outdated ? ' <span class="tag">outdated</span>' : ''}</div>`
        + (pl.line ? `<div class="quote">${esc(pl.line)}</div>` : '')
        + t.comments.map(n => `<div class="note"><b>${esc(n.author)}</b> <span class="muted">${esc(n.at.slice(0, 10))}</span><div class="body">${esc(n.body)}</div></div>`).join('')
        + (reply ? `<div class="draft"><span class="muted">Reply ready:</span> ${esc(reply)}</div>` : '')
        + (t.resolved ? '' : `<div class="acts">`
          + `<button class="act label" data-cmd="show" data-th="${esc(t.id)}">${icon('file')}<span>Show in the document</span></button>`
          + `<button class="act label" data-cmd="answer" data-th="${esc(t.id)}">${icon('edit')}<span>Answer in the spec</span></button>`
          + `<button class="act label" data-cmd="question" data-th="${esc(t.id)}">${icon('warning')}<span>To open questions</span></button>`
          + `<button class="act label" data-cmd="fix" data-th="${esc(t.id)}">${icon('sparkle')}<span>Fix with the agent</span></button>`
          + `<button class="act label" data-cmd="reply" data-th="${esc(t.id)}">${icon('arrow')}<span>Reply</span></button>`
          + `<button class="act label" data-cmd="resolve" data-th="${esc(t.id)}">${icon('check')}<span>Resolve</span></button></div>`) + '</div>';
    };
    h += open.map(threadHtml).join('');
    if (open.length) {
      const ready = open.filter(t => this.replies[t.id] || fromAgent[t.id]).length;
      h += `<div class="actions" style="margin-top:8px"><button class="btn" data-cmd="fixAll">${icon('sparkle')}Fix all with the agent</button>`
        + (ready ? `<button class="btn secondary" data-cmd="postReplies">Post ${ready} repl${ready === 1 ? 'y' : 'ies'} and resolve</button>` : '')
        + '<button class="btn secondary" data-cmd="comment">Comment</button></div>';
    }
    if (pr.decision === 'CHANGES_REQUESTED' && !open.length) { h += '<div class="actions" style="margin-top:8px"><button class="btn" data-cmd="again">Ask them to look again</button></div>'; }
    if (done.length) { h += `<details><summary class="muted">${done.length} resolved</summary>${done.map(threadHtml).join('')}</details>`; }
    return h + '</section>';
  }

  private render(focus: 'send' | 'feedback' | '' = '') {
    const t = this.t;
    this.files = changedFiles(t);
    // A pull request merged before, and back on develop since: done - not this round's.
    const last = prState(t);
    const pr = last && last.state === 'MERGED' && !onReviewBranch(t) ? null : last;
    const stale = staleOf(t);
    const root = t.project.root;
    const kind = { new: 'new', deleted: 'deleted', changed: '' } as Record<string, string>;
    let body = pr ? this.feedbackHtml(pr) : '';
    const left = unsent(t);
    if (!this.files.length && left) {
      body += `<div class="pr"><b>Not on GitHub yet</b> <span class="muted">${left.ahead} commit${left.ahead === 1 ? '' : 's'} on ${esc(left.branch)} - the last Send for review stopped before it was sent. Send again to finish.</span></div>`;
    }
    if (!this.files.length && !pr && !left) {
      body += `<div class="empty">${icon('pass', 'ok')}<div>Nothing changed in ${esc(t.title)} since the last commit.</div></div>`;
    }
    if (this.files.length) { body += `<div class="section-title h-ink" style="margin-top:18px">Changes since the last commit <span class="count">${this.files.length}</span></div>`; }
    this.files.forEach((f, fi) => {
      const rel = f.rel.replace(/^openspec\/changes\//, '');
      body += `<section class="file"><div class="fhead">${icon('file')}<b>${esc(rel)}</b>${kind[f.kind] ? ` <span class="tag">${kind[f.kind]}</span>` : ''}<span class="grow"></span>`
        + `<button class="act label" data-cmd="open" data-f="${fi}">${icon('edit')}<span>Open</span></button>`
        + (f.kind === 'changed' ? `<button class="act label" data-cmd="diff" data-f="${fi}">${icon('code')}<span>Side by side</span></button>` : '')
        + `<button class="act label" data-cmd="undoFile" data-f="${fi}">${icon('trash')}<span>Undo all of it</span></button></div>`;
      if (f.kind === 'new') {
        const lines = readText(path.join(root, f.rel)).replace(/\r/g, '').split('\n').slice(0, 80);
        body += `<div class="piece">${lines.map(l => `<div class="ln add">${esc(l) || '&nbsp;'}</div>`).join('')}</div>`;
      } else if (f.kind === 'deleted') {
        body += '<p class="muted">Deleted since the last commit.</p>';
      } else if (!f.hunks.length) {
        body += '<p class="muted">Only its line endings changed.</p>';
      }
      f.hunks.forEach((h, hi) => {
        body += `<div class="piece">${h.lines.map(l => `<div class="ln ${l[0] === '-' ? 'del' : l[0] === '+' ? 'add' : 'ctx'}">${esc(l.slice(1)) || '&nbsp;'}</div>`).join('')}`
          + `<div class="pfoot"><button class="act label" data-cmd="undoPiece" data-f="${fi}" data-h="${hi}">${icon('refresh')}<span>Undo this piece</span></button></div></div>`;
      });
      body += '</section>';
    });
    const changedList = this.files.map(f => `- ${f.rel.replace(/^openspec\/changes\//, '')}${f.kind === 'changed' ? ` (${f.hunks.length} piece${f.hunks.length === 1 ? '' : 's'})` : ` (${f.kind})`}`).join('\n');
    const again = pr && (pr.state === 'CLOSED' || pr.decision === 'CHANGES_REQUESTED');
    const send = this.files.length || left || this.log.length ? `<section class="send" id="send"><div class="section-title h-accent">${again ? 'Send the fixes' : 'Send for review'}</div>
<p class="muted">${pr && pr.state !== 'MERGED' ? `Adds these to pull request #${pr.number}${pr.state === 'CLOSED' ? ' and opens it again' : ''}.` : 'Saves these files on a branch of their own, sends it to GitHub and opens a pull request for the team to review - no commands.'}</p>
<label>Branch<input id="branch" value="${esc(branchOf(t))}"></label>
<label>Title<input id="title" value="${esc(again ? `docs: ${t.title} - review fixes` : `docs: ${t.title}`)}"></label>
<label>What changed<textarea id="body" rows="5">${esc(changedList)}</textarea></label>
${stale.length ? `<div class="callout" style="margin-top:12px"><div class="head">${icon('warning')}Out of date first</div><p>${esc(stale.join(', '))}: documents older than what they are written from. Update them (Details: Update with the agent) or mark them in sync, then send - so the reviewers get documents that agree.</p></div>` : ''}<div class="actions">${this.files.length || left ? `<button class="btn${stale.length ? ' secondary' : ''}" data-cmd="send">${icon('export')}${stale.length ? 'Send anyway' : again ? 'Send the fixes' : 'Send for review'}</button>` : ''}</div>
<pre id="log">${esc(this.log.join('\n'))}</pre></section>` : '';
    this.panel.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>${BASE_CSS}
body { background: var(--vscode-editor-background); font-family: var(--vscode-markdown-font-family, var(--vscode-font-family)); font-size: var(--vscode-markdown-font-size, 14px); line-height: 1.55; }
.page { max-width: 1120px; margin: 0 auto; padding: 18px 16px 80px; }
h1 { font-size: 1.3em; font-weight: 600; margin: 0 0 2px; display: flex; align-items: center; gap: 8px; }
h1 .ico { color: var(--nm-accent); }
.sub { color: var(--vscode-descriptionForeground); margin: 0 0 16px; }
.grow { flex: 1; }
.pr { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 12px; border: 1px solid var(--vscode-panel-border); border-left: 3px solid var(--nm-accent); border-radius: 6px; margin-bottom: 16px; }
.pr.merged, .pr.approved { border-left-color: var(--nm-green); }
.pr.changes_requested, .pr.closed { border-left-color: var(--nm-amber); }
#feedback { margin-bottom: 22px; }
.note { margin: 6px 0; } .note .body { white-space: pre-wrap; }
.thread { margin: 10px 0; padding: 8px 12px; border: 1px solid var(--vscode-panel-border); border-left: 3px solid var(--nm-amber); border-radius: 6px; }
.thread.resolved { border-left-color: var(--nm-green); opacity: .75; }
.thread .where { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.thread .where .ico { color: var(--nm-accent); }
.thread .item { color: var(--nm-accent-text); }
.quote { margin: 6px 0; padding: 4px 10px; border-left: 3px solid var(--vscode-textBlockQuote-border); background: var(--vscode-textBlockQuote-background); white-space: pre-wrap; }
.draft { margin: 6px 0; padding: 4px 10px; border: 1px dashed var(--vscode-panel-border); border-radius: 4px; }
.acts { display: flex; flex-wrap: wrap; gap: 2px; margin-top: 6px; }
details summary { cursor: pointer; margin-top: 10px; }
.file { margin: 0 0 18px; border: 1px solid var(--vscode-panel-border); border-radius: 6px; overflow: hidden; }
.fhead { display: flex; align-items: center; gap: 6px; padding: 6px 10px; background: var(--vscode-sideBarSectionHeader-background, var(--vscode-editorWidget-background)); border-bottom: 1px solid var(--vscode-panel-border); }
.fhead .ico { color: var(--nm-accent); }
.tag { font-size: .8em; padding: 0 6px; border-radius: 8px; border: 1px solid var(--vscode-panel-border); color: var(--vscode-descriptionForeground); }
.piece { padding: 6px 0; border-bottom: 1px solid var(--vscode-panel-border); }
.piece:last-child { border-bottom: none; }
.ln { white-space: pre-wrap; word-break: break-word; padding: 1px 12px 1px 28px; position: relative; }
.ln::before { position: absolute; left: 12px; font-weight: 700; }
.ln.del { background: rgba(219, 54, 63, .10); text-decoration: line-through; text-decoration-color: rgba(219, 54, 63, .45); }
.ln.del::before { content: '−'; color: var(--nm-accent); }
.ln.add { background: rgba(62, 156, 106, .12); }
.ln.add::before { content: '+'; color: var(--nm-green); }
.ln.ctx { color: var(--vscode-descriptionForeground); }
.pfoot { display: flex; justify-content: flex-end; padding: 2px 8px 0; }
.send { margin-top: 26px; padding: 14px 16px; border: 1px solid var(--vscode-panel-border); border-radius: 8px; background: var(--vscode-input-background); }
.send label { display: block; margin: 10px 0 0; font-size: .9em; color: var(--vscode-descriptionForeground); }
.send input, .send textarea { display: block; width: 100%; margin-top: 3px; padding: 6px 8px; border-radius: 4px; font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-editor-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); }
.send .actions { margin-top: 12px; }
#log { white-space: pre-wrap; margin: 10px 0 0; font-family: var(--vscode-editor-font-family); font-size: .9em; color: var(--vscode-descriptionForeground); }
#log:empty { display: none; }
.empty { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 50px 0; color: var(--vscode-descriptionForeground); }
.empty .ico { width: 28px; height: 28px; }
</style></head><body><div class="page">
<h1>${icon('change')}Review: ${esc(t.title)}</h1>
<p class="sub">${pr ? `On GitHub as pull request #${pr.number}. ` : ''}${this.files.length ? `${this.files.length} file${this.files.length === 1 ? '' : 's'} changed since the last commit - red: taken out, green: put in.` : ''}</p>
${body}${send}
</div><script>
const vscode = acquireVsCodeApi();
document.addEventListener('click', e => {
  const b = e.target.closest('[data-cmd]');
  if (!b) { return; }
  e.preventDefault();
  const m = { cmd: b.dataset.cmd, f: b.dataset.f !== undefined ? Number(b.dataset.f) : undefined, h: b.dataset.h !== undefined ? Number(b.dataset.h) : undefined, th: b.dataset.th };
  if (b.matches('.btn')) { b.disabled = true; b.classList.add('busy'); setTimeout(() => { b.disabled = false; b.classList.remove('busy'); }, 8000); }
  if (m.cmd === 'send') { m.branch = document.getElementById('branch').value; m.title = document.getElementById('title').value; m.body = document.getElementById('body').value; }
  vscode.postMessage(m);
});
window.addEventListener('message', e => { if (e.data.log !== undefined) { document.getElementById('log').textContent = e.data.log; } });
${focus ? `document.getElementById('${focus}')?.scrollIntoView();` : ''}
</script></body></html>`;
  }
}
