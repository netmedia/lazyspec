// Review and send: what changed in a change (or a group's changes) since the last commit, on one page - each piece
// before and after, to keep or undo - and Send for review: a branch, a commit and a pull request in one click (git and
// gh, no commands to type). Its pull request's state then shows in Details (open, checks, merged) with Done.

import * as cp from 'child_process';
import * as path from 'path';
import * as vscode from 'vscode';
import { Change, Project, readText } from './model';
import { relPath, slug, undoFile, undoHunk, undoRows, UndoFile } from './ops';
import { BASE_CSS, esc, icon } from './ui';

export interface ReviewTarget { project: Project; changes: Change[]; title: string; key: string }
export interface PullRequest { number: number; state: 'OPEN' | 'MERGED' | 'CLOSED'; url: string; checks: 'pass' | 'fail' | 'pending' | '' }
interface Sent { branch: string; base: string }

let memento: vscode.Memento;
let onChange: () => void = () => { /* set by init */ };
let output: vscode.OutputChannel;
export function initReview(m: vscode.Memento, changed: () => void, out: vscode.OutputChannel) { memento = m; onChange = changed; output = out; }

/** The files of these changes changed since the last commit (their sync notes too, which undoRows leaves out). */
export function changedFiles(t: ReviewTarget): UndoFile[] {
  const dirs = t.changes.map(c => relPath(t.project.root, c.dir) + '/');
  return (undoRows(t.project.root) || []).filter(f => dirs.some(d => f.rel.startsWith(d)));
}
function sentKey(t: ReviewTarget) { return `lazyspec.review:${t.project.root}:${t.key}`; }
function sent(t: ReviewTarget): Sent | undefined { return memento?.get<Sent>(sentKey(t)); }
export function branchOf(t: ReviewTarget): string { return sent(t)?.branch || `spec/${slug(t.key.replace(/^change:/, '').replace(/^group:/, 'group-'))}`; }

const quietEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
function run(root: string, cmd: string, args: string[]): { code: number; out: string; err: string } {
  const r = cp.spawnSync(cmd, args, { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 120000, env: quietEnv });
  return { code: r.status ?? -1, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() || (r.error ? r.error.message : '') };
}
/** The same, without holding the window (push and gh can take a while); never asks for a password - fails instead. */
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

// --- the pull request's state, for Details: cached, fetched in the background (gh), Details told when it's there ---
const prs = new Map<string, { at: number; pr: PullRequest | null }>();
export function pullRequest(t: ReviewTarget): PullRequest | null {
  const branch = branchOf(t);
  const k = `${t.project.root}|${branch}`;
  const c = prs.get(k);
  if (!c || Date.now() - c.at > 60000) {
    prs.set(k, { at: Date.now(), pr: c?.pr ?? null });
    cp.execFile('gh', ['pr', 'list', '--head', branch, '--state', 'all', '--limit', '1', '--json', 'number,state,url,statusCheckRollup'], { cwd: t.project.root, windowsHide: true }, (err, stdout) => {
      let pr: PullRequest | null = null;
      try {
        const o = JSON.parse(stdout || '[]')[0];
        if (!err && o) {
          const rs = (o.statusCheckRollup || []) as { conclusion?: string; state?: string; status?: string }[];
          const vals = rs.map(r => (r.conclusion || r.state || r.status || '').toUpperCase());
          const checks = !vals.length ? '' : vals.some(v => ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT'].includes(v)) ? 'fail' : vals.every(v => ['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(v)) ? 'pass' : 'pending';
          pr = { number: o.number, state: o.state, url: o.url, checks };
        }
      } catch { /* no gh, no PR */ }
      const before = JSON.stringify(prs.get(k)?.pr ?? null);
      prs.set(k, { at: Date.now(), pr });
      if (JSON.stringify(pr) !== before) { onChange(); }
    });
  }
  return prs.get(k)?.pr ?? null;
}

/** Send for review: a branch (from develop or main; kept when already on it), the changes' folders committed, pushed,
 *  a pull request opened (or the open one kept). Each step said in `log`; false and why when a step fails. */
export async function sendForReview(t: ReviewTarget, branch: string, title: string, body: string, log: (s: string) => void): Promise<boolean> {
  const root = t.project.root;
  const step = async (what: string, cmd: string, args: string[]) => {
    log(`${what}...`);
    const r = await runAsync(root, cmd, args);
    output.appendLine(`> ${cmd} ${args.join(' ')}\n${[r.out, r.err].filter(x => x).join('\n')}`);
    if (r.code !== 0) {
      const why = r.err || r.out || `${cmd} ended with ${r.code}`;
      log(`  Stopped: ${why}`);
      void vscode.window.showErrorMessage(`Send for review stopped at "${what}": ${why.split('\n')[0]}`, 'Show Output').then(pk => { if (pk) { output.show(true); } });
    }
    return r;
  };
  const cur = run(root, 'git', ['rev-parse', '--abbrev-ref', 'HEAD']).out;
  if (!cur) { log('Not a git repository (or git is not installed).'); return false; }
  const integration = ['develop', 'main', 'master'];
  let base = sent(t)?.base || '';
  if (!base) { base = integration.includes(cur) ? cur : run(root, 'git', ['rev-parse', '--verify', '--quiet', 'origin/develop']).code === 0 ? 'develop' : 'main'; }
  if (cur !== branch) {
    const exists = run(root, 'git', ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).code === 0;
    if ((await step(exists ? `Switching to ${branch}` : `New branch ${branch}`, 'git', exists ? ['switch', branch] : ['switch', '-c', branch])).code !== 0) { return false; }
  }
  const dirs = t.changes.map(c => relPath(root, c.dir));
  if ((await step('Taking the changes', 'git', ['add', '-A', '--', ...dirs])).code !== 0) { return false; }
  if (run(root, 'git', ['diff', '--cached', '--quiet', '--', ...dirs]).code === 0) { log('  nothing new to commit'); }
  else if ((await step('Saving them (commit)', 'git', ['commit', '-m', title, ...(body.trim() ? ['-m', body.trim()] : []), '--', ...dirs])).code !== 0) { return false; }
  if ((await step('Sending them to GitHub (push)', 'git', ['push', '-u', 'origin', branch])).code !== 0) { return false; }
  await memento.update(sentKey(t), { branch, base } as Sent);
  const open = run(root, 'gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'url', '--limit', '1']);
  let url = '';
  try { url = JSON.parse(open.out || '[]')[0]?.url || ''; } catch { /* none */ }
  if (!url) {
    const pr = await step(`Opening the pull request to ${base}`, 'gh', ['pr', 'create', '--base', base, '--head', branch, '--title', title, '--body', body.trim() || title]);
    if (pr.code !== 0) { return false; }
    url = (pr.out.match(/https:\/\/\S+/) || [''])[0];
  } else { log('The pull request was already open: updated.'); }
  prs.delete(`${root}|${branch}`);
  log(url ? `Done: ${url}` : 'Done.');
  if (url) { void vscode.env.openExternal(vscode.Uri.parse(url)); }
  onChange();
  return true;
}

/** After the merge: back to the integration branch, up to date, the review branch removed. */
export async function finishReview(t: ReviewTarget) {
  const s = sent(t);
  const root = t.project.root;
  if (!s) { return; }
  const steps: [string, string[]][] = [['git', ['switch', s.base]], ['git', ['pull']], ['git', ['branch', '-d', s.branch]]];
  for (const [cmd, args] of steps) {
    const r = run(root, cmd, args);
    output.appendLine(`> ${cmd} ${args.join(' ')}\n${[r.out, r.err].filter(x => x).join('\n')}`);
    if (r.code !== 0) { void vscode.window.showWarningMessage(`${cmd} ${args.join(' ')}: ${r.err || r.out}`, 'Show Output').then(p => { if (p) { output.show(true); } }); return; }
  }
  await memento.update(sentKey(t), undefined);
  prs.delete(`${root}|${s.branch}`);
  void vscode.window.showInformationMessage(`${t.title}: merged - back on ${s.base}, up to date.`);
  onChange();
}

// --- the page ---------------------------------------------------------------------------------------------------

export class ReviewPanel {
  private static panels = new Map<string, ReviewPanel>();
  private log: string[] = [];
  private files: UndoFile[] = [];
  private constructor(private t: ReviewTarget, private readonly panel: vscode.WebviewPanel, private readonly reload: () => void) {
    panel.onDidDispose(() => ReviewPanel.panels.delete(this.id));
    panel.webview.onDidReceiveMessage(m => this.onMessage(m));
  }
  private get id() { return `${this.t.project.root}|${this.t.key}`; }
  static show(t: ReviewTarget, reload: () => void, focusSend = false) {
    const id = `${t.project.root}|${t.key}`;
    let p = ReviewPanel.panels.get(id);
    if (!p) {
      const panel = vscode.window.createWebviewPanel('lazyspec.review', `Review: ${t.title}`, vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
      p = new ReviewPanel(t, panel, reload);
      ReviewPanel.panels.set(id, p);
    } else { p.t = t; p.panel.reveal(); }
    p.render(focusSend);
  }
  static refreshAll(find: (t: ReviewTarget) => ReviewTarget | null) {
    for (const p of ReviewPanel.panels.values()) { const n = find(p.t); if (n) { p.t = n; p.render(); } }
  }

  private async onMessage(m: { cmd: string; f?: number; h?: number; branch?: string; title?: string; body?: string }) {
    const f = m.f !== undefined ? this.files[m.f] : undefined;
    const root = this.t.project.root;
    if (m.cmd === 'open' && f) { await vscode.commands.executeCommand('lazyspec.openFile', path.join(root, f.rel)); }
    if (m.cmd === 'diff' && f) { await vscode.commands.executeCommand('git.openChange', vscode.Uri.file(path.join(root, f.rel))); }
    if (m.cmd === 'undoPiece' && f && m.h !== undefined && f.hunks[m.h]) { undoHunk(root, f.hunks[m.h]); this.reload(); this.render(); }
    if (m.cmd === 'undoFile' && f) {
      const ok = await vscode.window.showWarningMessage(`Undo every change in ${f.rel} since the last commit?`, { modal: true }, 'Undo');
      if (ok) { undoFile(root, f); this.reload(); this.render(); }
    }
    if (m.cmd === 'refresh') { this.render(); }
    if (m.cmd === 'send') {
      this.log = [];
      const add = (s: string) => { this.log.push(s); void this.panel.webview.postMessage({ log: this.log.join('\n') }); };
      const ok = await sendForReview(this.t, (m.branch || '').trim() || branchOf(this.t), (m.title || '').trim() || `docs: ${this.t.title}`, m.body || '', add);
      if (ok) { this.reload(); }
      this.render();
    }
    if (m.cmd === 'pr') { const pr = pullRequest(this.t); if (pr) { void vscode.env.openExternal(vscode.Uri.parse(pr.url)); } }
    if (m.cmd === 'done') { await finishReview(this.t); this.reload(); this.render(); }
  }

  private render(focusSend = false) {
    const t = this.t;
    this.files = changedFiles(t);
    const pr = pullRequest(t);
    const root = t.project.root;
    const kind = { new: 'new', deleted: 'deleted', changed: '' } as Record<string, string>;
    let body = '';
    if (pr) {
      const st = pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : 'in review';
      const ck = pr.checks === 'pass' ? `${icon('pass', 'ok')}checks passed` : pr.checks === 'fail' ? `${icon('warning', 'warn')}checks failed` : pr.checks === 'pending' ? 'checks running' : '';
      body += `<div class="pr ${pr.state.toLowerCase()}"><b>Pull request #${pr.number}</b> <span>${st}</span> <span class="muted">${ck}</span><span class="grow"></span>`
        + `<button class="btn secondary" data-cmd="pr">Open on GitHub</button>${pr.state === 'MERGED' && sent(t) ? '<button class="btn" data-cmd="done">Done: back to develop</button>' : ''}</div>`;
    }
    if (!this.files.length) {
      body += `<div class="empty">${icon('pass', 'ok')}<div>Nothing changed in ${esc(t.title)} since the last commit.</div></div>`;
    }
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
    const left = unsent(t);
    if (!this.files.length && left) {
      body += `<div class="pr"><b>Not on GitHub yet</b> <span class="muted">${left.ahead} commit${left.ahead === 1 ? '' : 's'} on ${esc(left.branch)} - the last Send for review stopped before it was sent. Send again to finish.</span></div>`;
    }
    const send = this.files.length || left || this.log.length ? `<section class="send" id="send"><div class="section-title h-accent">Send for review</div>
<p class="muted">Saves these files on a branch of their own, sends it to GitHub and opens a pull request for the team to review - no commands.</p>
<label>Branch<input id="branch" value="${esc(branchOf(t))}"></label>
<label>Title<input id="title" value="${esc(`docs: ${t.title}`)}"></label>
<label>What changed<textarea id="body" rows="5">${esc(changedList)}</textarea></label>
<div class="actions">${this.files.length || left ? `<button class="btn" data-cmd="send">${icon('export')}Send for review</button>` : ''}</div>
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
.pr.merged { border-left-color: var(--nm-green); }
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
<p class="sub">${this.files.length ? `${this.files.length} file${this.files.length === 1 ? '' : 's'} changed since the last commit - red: taken out, green: put in. Keep them as they are, or undo a piece.` : 'Since the last commit.'}</p>
${body}${send}
</div><script>
const vscode = acquireVsCodeApi();
document.addEventListener('click', e => {
  const b = e.target.closest('[data-cmd]');
  if (!b) { return; }
  e.preventDefault();
  const m = { cmd: b.dataset.cmd, f: b.dataset.f !== undefined ? Number(b.dataset.f) : undefined, h: b.dataset.h !== undefined ? Number(b.dataset.h) : undefined };
  if (m.cmd === 'send') { b.disabled = true; m.branch = document.getElementById('branch').value; m.title = document.getElementById('title').value; m.body = document.getElementById('body').value; }
  vscode.postMessage(m);
});
window.addEventListener('message', e => { if (e.data.log !== undefined) { document.getElementById('log').textContent = e.data.log; } });
${focusSend ? "document.getElementById('send')?.scrollIntoView();" : ''}
</script></body></html>`;
  }
}
