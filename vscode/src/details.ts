// Details: the selected change, spec or group, as LazySpec's details pane - a header with what it is and its
// actions, its counts, what is out of date, tasks by group, capabilities, why, documents; a group's description,
// what it requires, its changes and dependencies. In VS Code's own look (ui.ts).

import * as path from 'path';
import * as vscode from 'vscode';
import { Change, itemTitle, Project, readText, section, Spec } from './model';
import { revertPlan, StaleDoc } from './ops';
import type { PrState } from './feedback';
import { BASE_CSS, esc, icon, meter, progress } from './ui';

export type Selected =
  | { kind: 'change'; project: Project; change: Change }
  | { kind: 'spec'; project: Project; spec: Spec }
  | { kind: 'group'; project: Project; id: string }
  | { kind: 'overview'; project: Project }
  | null;

function link(file: string, label: string, line = 0, cls = 'row'): string {
  return `<a href="#" class="${cls}" data-open="${esc(file)}" data-line="${line}" data-text="${line ? esc(label) : ''}">`;
}
function run(command: string, args: unknown[] = []): string {
  return `data-run="${esc(command)}" data-args="${esc(JSON.stringify(args))}"`;
}
/** A link to another item, shown here in Details: a group, a change or a spec. */
function go(target: { kind: 'group'; id: string } | { kind: 'change'; dir: string } | { kind: 'spec'; path: string } | { kind: 'overview' }): string {
  return `data-go="${esc(JSON.stringify(target))}"`;
}
function button(command: string, label: string, args: unknown[] = [], secondary = true): string {
  return `<button class="btn${secondary ? ' secondary' : ''}" ${run(command, args)}>${esc(label)}</button>`;
}
function action(command: string, ico: string, title: string, args: unknown[] = []): string {
  return `<button class="act" title="${esc(title)}" aria-label="${esc(title)}" ${run(command, args)}>${icon(ico)}</button>`;
}
function stat(value: string | number, label: string, cls = ''): string {
  return `<div class="stat${cls ? ' ' + cls : ''}"><b>${esc(String(value))}</b><span>${esc(label)}</span></div>`;
}
function sectionTitle(title: string, count?: string | number, hue = 'accent'): string {
  return `<div class="section-title h-${hue}">${esc(title)}${count !== undefined ? ` <span class="count">${esc(String(count))}</span>` : ''}</div>`;
}
/** The header: the icon, the title, a line under it, then the primary action and the icon actions. */
const LEAD: Record<string, string> = { change: 'accent', spec: 'amber', layers: 'accent' };
function header(ico: string, title: string, meta: string, where: string, primary: string, actions: string): string {
  return `<header><div class="who"><div class="title">${icon(ico, `lead tint h-${LEAD[ico] || 'accent'}`)}<h2>${esc(title)}</h2></div><div class="meta">${meta}</div>${where ? `<div class="where mono" title="${esc(where)}">${esc(where)}</div>` : ''}</div>
${primary || actions ? `<div class="tools">${primary}${actions}</div>` : ''}</header>`;
}
/** A long text, three lines until Read more (its choice kept by key while Details redraws). */
const openTexts = new Set<string>();
function clamp(key: string, text: string, cls = ''): string {
  return `<div class="clamp-box"><p class="clamp ${cls}" data-clamp="${esc(key)}" data-expanded="${openTexts.has(key) ? 1 : 0}">${esc(text)}</p><a href="#" class="more" data-more="${esc(key)}" hidden>Read more ›</a></div>`;
}
/** How long ago, in words. */
function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) { return 'just now'; }
  if (m < 60) { return `${m} min ago`; }
  const h = Math.round(m / 60);
  if (h < 24) { return `${h} h ago`; }
  const d = Math.round(h / 24);
  return d < 31 ? `${d} ${d === 1 ? 'day' : 'days'} ago` : new Date(ms).toISOString().slice(0, 10);
}
/** A markdown section's first lines as plain text. */
function summary(text: string, max = 600): string {
  const plain = text.replace(/<!--[\s\S]*?-->/g, '').replace(/\*\*/g, '').replace(/`/g, '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').trim();
  return plain.length > max ? plain.slice(0, max).replace(/\s+\S*$/, '') + ' ...' : plain;
}

const CSS = `${BASE_CSS}
/* The page scrolls above the foot; the foot (who makes it) stays put. */
html, body { height: 100%; }
body { display: flex; flex-direction: column; overflow: hidden; }
main { flex: 1; min-height: 0; overflow-y: auto; padding: 8px 10px 16px 12px; }
footer { flex: none; padding: 6px 10px 12px 12px; }
header .title { display: flex; align-items: flex-start; gap: 8px; }
header .lead { margin-top: 2px; }
header h2 { font-size: 1.08em; font-weight: 600; margin: 0; line-height: 1.4; word-break: break-word; }
header .meta { display: flex; flex-wrap: wrap; gap: 4px 12px; margin: 3px 0 0 24px; }
header .where { margin: 2px 0 0 24px; font-size: .85em; color: var(--vscode-descriptionForeground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* The header: what it is on the left; Read and the actions as a small button group on the right (below, when narrow). */
header { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 8px 10px; }
header .who { flex: 1 1 170px; min-width: 0; }
.tools { flex: none; display: inline-flex; align-items: center; gap: 1px; padding: 2px; border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); border-radius: 6px; background: var(--vscode-input-background); }
.tools .btn { min-height: 22px; padding: 0 8px 0 6px; gap: 4px; border-radius: 4px; margin-right: 2px; font-size: .92em; }
.tools .btn .ico { width: 14px; height: 14px; }
.progress { margin-top: 12px; }
.progress .line { display: flex; justify-content: space-between; font-size: .9em; color: var(--vscode-descriptionForeground); margin-bottom: 4px; font-variant-numeric: tabular-nums; }
.stats { margin-top: 10px; }
.mini { width: 34px; flex: none; }
.callout .row { margin: 0 -4px; padding: 0 4px; }
.callout p { margin: 4px 0 2px; }
p { margin: 4px 0; line-height: 1.45; }
.why { color: var(--vscode-foreground); }
.docs .row .ico { width: 14px; height: 14px; }
.flip { transform: scaleX(-1); }
.clamp-box { position: relative; margin: 4px 0 0; }
.clamp { margin: 0; }
.clamp.shut { display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
/* Read more: at the right end of the third line, over the text's end (faded in); Collapse: under the text. */
.more[hidden] { display: none; }
.more { font-size: .92em; white-space: nowrap; }
.more.over { position: absolute; right: 0; bottom: 0; padding-left: 2.5em; background: linear-gradient(to right, transparent, var(--vscode-sideBar-background, var(--vscode-editor-background)) 2em); }
.more.under { display: inline-block; margin-top: 2px; }
.more:focus:not(:focus-visible) { outline: none; }
.spin.small { width: 13px; height: 13px; border-width: 2px; }
.spin { width: 24px; height: 24px; border-radius: 50%; border: 3px solid var(--nm-accent); border-right-color: transparent; animation: nm-spin .8s linear infinite; }
.next { margin-top: 8px; padding: 8px 10px; border: 1px dashed var(--vscode-panel-border); border-radius: 6px; }
.next .actions { margin-top: 6px; }
.empty { display: flex; flex-direction: column; align-items: center; text-align: center; gap: 8px; padding: 24px 8px; color: var(--vscode-descriptionForeground); }
.empty .ico { width: 28px; height: 28px; opacity: .6; stroke-width: 1; }
.note { margin-top: 10px; font-size: .9em; }
.back { display: inline-flex; align-items: center; gap: 4px; margin: 0 0 8px; font-size: .92em; }
.lnk { color: inherit; } .lnk:hover { color: inherit; text-decoration: underline; }
.lnk.muted { color: var(--vscode-descriptionForeground); }
/* Who makes it: a card at the foot, as the chat's input box. */
.brand { border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); background: var(--vscode-input-background); border-radius: 8px; padding: 7px 10px; font-size: .92em; line-height: 1.55; }
.brand > div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.brand .dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--nm-accent); margin-right: 7px; vertical-align: 0; }
.brand .name { font-weight: 700; }
.brand .nm { font-weight: 700; color: var(--nm-accent); }
.brand .keys { color: inherit; } .brand .keys:hover { color: inherit; }
.brand .keys b { color: var(--nm-amber); font-weight: 700; margin-right: 3px; }
`;

export class DetailsView implements vscode.WebviewViewProvider {
  private view?: vscode.WebviewView;
  private selected: Selected = null;
  /** Is the agent updating this change now (set by the extension). */
  syncing?: (c: Change) => boolean;
  /** The first load running: what it says (empty: loaded). */
  private loading = '';
  setLoading(msg: string): void { this.loading = msg; this.render(); }
  /** Review: how many files of these changes changed since the last commit, and their pull request (set by the extension). */
  reviewInfo?: (p: Project, changes: Change[], key: string, title: string) => { changed: number; pr: PrState | null; branch: string; unsent: number; onBranch: boolean };
  /** Where a link in Details came from, for Back. */
  private history: NonNullable<Selected>[] = [];
  constructor(private readonly staleOf: (p: Project, c: Change) => StaleDoc[] | undefined, private readonly version = '', private readonly projects: () => Project[] = () => []) { }
  /** Nothing chosen: the first project's overview. */
  private shown(): NonNullable<Selected> | null {
    const p = this.projects()[0];
    return this.selected || (p ? { kind: 'overview', project: p } : null);
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, enableCommandUris: false };
    view.webview.onDidReceiveMessage(m => {
      if (m.open) { void vscode.commands.executeCommand('lazyspec.openAt', m.open, m.line || 0, m.text || ''); }
      if (m.run) { void vscode.commands.executeCommand(m.run, ...(m.args || [])); }
      if (typeof m.clamp === 'string') { if (m.expanded) { openTexts.add(m.clamp); } else { openTexts.delete(m.clamp); } return; }
      if (m.go) { this.go(m.go); }
      if (m.back) { const b = this.history.pop(); if (b) { this.selected = b; this.render(); } }
      if (typeof m.web === 'string' && /^https:\/\/(netmedia\.agency$|github\.com\/)/.test(m.web)) { void vscode.env.openExternal(vscode.Uri.parse(m.web)); }
      // Tab / Shift+Tab here: the next pane (round to the Scope), the previous one (Undo).
      if (m.pane) { void vscode.commands.executeCommand(m.pane === 'prev' ? 'lazyspec.focusUndo' : 'lazyspec.focusScope'); }
    });
    this.render();
  }
  show(sel: Selected): void { this.selected = sel; this.history = []; this.render(); }
  /** A link in Details: the group, change or spec, in the same project; Back returns. */
  private go(t: { kind: string; id?: string; dir?: string; path?: string }): void {
    const cur = this.shown();
    if (!cur) { return; }
    const p = cur.project;
    let next: Selected = null;
    if (t.kind === 'group') { next = { kind: 'group', project: p, id: t.id || '' }; }
    else if (t.kind === 'change') { const c = p.changes.find(x => x.dir === t.dir) || (p.projectTasks?.dir === t.dir ? p.projectTasks : undefined); if (c) { next = { kind: 'change', project: p, change: c }; } }
    else if (t.kind === 'spec') { const s = p.specs.find(x => x.path === t.path); if (s) { next = { kind: 'spec', project: p, spec: s }; } }
    else if (t.kind === 'overview') { next = { kind: 'overview', project: p }; }
    if (!next) { return; }
    this.history.push(cur);
    this.selected = next;
    this.render();
  }
  current(): Selected { return this.selected; }
  /** After a reload: the same item, from the new project. */
  refresh(find: (s: NonNullable<Selected>) => Selected): void {
    if (this.selected) { this.selected = find(this.selected); }
    this.history = this.history.map(find).filter((x): x is NonNullable<Selected> => !!x);
    this.render();
  }

  private render(): void {
    if (!this.view) { return; }
    const s = this.loading ? null : this.shown();
    let body = this.loading ? `<div class="empty"><div class="spin"></div><div>${esc(this.loading)}</div></div>` : `<div class="empty">${icon('spec')}<div>No OpenSpec project here yet.</div></div>`;
    let title = '';
    if (s?.kind === 'change') { body = this.change(s.project, s.change); title = itemTitle(s.change); }
    else if (s?.kind === 'spec') { body = this.spec(s.spec); title = itemTitle(s.spec); }
    else if (s?.kind === 'group') { body = this.group(s.project, s.id); title = s.project.groupTitle(s.id); }
    else if (s?.kind === 'overview') { body = this.overview(s.project); title = 'Overview'; }
    this.view.description = title;
    this.view.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>${CSS}</style></head><body><main>${this.history.length && s ? `<a href="#" class="back" data-back="1">${icon('arrow', 'flip')}Back</a>` : s && s.kind !== 'overview' ? `<a href="#" class="back" ${go({ kind: 'overview' })}>${icon('arrow', 'flip')}Overview</a>` : ''}${body}</main>
<footer><div class="brand"><div><span class="dot"></span><span class="name">LazySpec</span> <span class="muted">${esc(this.version)} by</span> <span class="nm">Netmedia</span></div>
<div class="muted"><a href="#" data-web="https://netmedia.agency" title="https://netmedia.agency">netmedia.agency</a> · <a href="#" class="keys" ${run('lazyspec.help')}><b>?</b>help and keys</a></div></div></footer>
<script>
const vscode = acquireVsCodeApi();
// Long texts: three lines with Read more at the end of the third, Collapse under the whole text - only when longer
// than three lines. Measured once it has a size (the page isn't laid out yet when this runs); open stays open.
const toggles = new Map();
for (const el of document.querySelectorAll('[data-clamp]')) {
  const key = el.dataset.clamp, more = document.querySelector('[data-more="' + CSS.escape(key) + '"]');
  let open = el.dataset.expanded === '1';
  const show = () => {
    el.classList.toggle('shut', !open);
    more.textContent = open ? '\u2039 Collapse' : 'Read more \u203a';
    more.classList.toggle('over', !open); more.classList.toggle('under', open);
  };
  let width = 0;
  const measure = () => {
    // Only when its width changed (its own height changes when it opens or closes).
    if (!el.clientWidth || el.clientWidth === width) { return; }
    width = el.clientWidth;
    el.classList.remove('shut');
    const full = el.getBoundingClientRect().height;
    el.classList.add('shut');
    const long = full > el.getBoundingClientRect().height + 4;
    more.hidden = !long;
    if (long) { show(); } else { el.classList.remove('shut'); }
  };
  toggles.set(key, () => { open = !open; show(); vscode.postMessage({ clamp: key, expanded: open }); });
  new ResizeObserver(() => measure()).observe(el);
  measure();
}
// Working: the clicked button turns into a spinner until the page is drawn again (8 s at most).
function busy(b) {
  if (!b.matches('.btn')) { return; }
  b.disabled = true; b.classList.add('busy');
  setTimeout(() => { b.disabled = false; b.classList.remove('busy'); }, 8000);
}
document.addEventListener('click', e => {
  const mo = e.target.closest('[data-more]');
  if (mo) { e.preventDefault(); const f = toggles.get(mo.dataset.more); if (f) { f(); } return; }
  const a = e.target.closest('[data-open]');
  if (a) { e.preventDefault(); vscode.postMessage({ open: a.dataset.open, line: Number(a.dataset.line), text: a.dataset.text }); return; }
  const k = e.target.closest('[data-back]');
  if (k) { e.preventDefault(); vscode.postMessage({ back: 1 }); return; }
  const g = e.target.closest('[data-go]');
  if (g) { e.preventDefault(); vscode.postMessage({ go: JSON.parse(g.dataset.go) }); return; }
  const w = e.target.closest('[data-web]');
  if (w) { e.preventDefault(); vscode.postMessage({ web: w.dataset.web }); return; }
  const b = e.target.closest('[data-run]');
  if (b) { e.preventDefault(); busy(b); vscode.postMessage({ run: b.dataset.run, args: JSON.parse(b.dataset.args) }); }
});
document.addEventListener('keydown', e => { if (e.key === 'Tab') { e.preventDefault(); vscode.postMessage({ pane: e.shiftKey ? 'prev' : 'next' }); } });
</script></body></html>`;
  }

  private change(p: Project, c: Change): string {
    const target = { type: 'change', root: p.root, name: c.name };
    const stale = c.archived ? undefined : this.staleOf(p, c);
    const pill = { 'Draft': 'draft', 'In Progress': 'on', 'Completed': 'done', 'Archived': 'arch' }[c.stage];
    let meta = `<span class="pill ${pill}">${esc(c.stage)}</span>`;
    if (stale?.length) { meta += '<span class="pill stale">Out of date</span>'; }
    if (c.group && p.grouping) { meta += `<span class="muted">${esc(p.groupTitle(c.group))}</span>`; }
    const actions = action('lazyspec.openFile', 'code', 'Source (the Markdown)', [c.path]) + action('lazyspec.exportItem', 'export', 'Export for the client...', [target])
      + (c.archived ? '' : action('lazyspec.archive', 'archive', 'Archive...', [target]));
    let h = header('change', itemTitle(c), meta, `openspec/changes/${c.archived ? 'archive/' : ''}${c.name}/`,
      `<button class="btn" ${run('lazyspec.read', [target])}>${icon('book')}Read</button>`
      + (c.archived ? '' : `<button class="btn secondary" title="openspec validate ${esc(c.name)} --strict" ${run('lazyspec.validateItem', [target])}>${icon('pass')}Validate</button>`), actions);

    if (c.total) {
      const pct = Math.round((100 * c.done) / c.total);
      h += `<div class="progress"><div class="line"><span>${c.done} of ${c.total} tasks</span><span>${pct}%</span></div>${meter(c.done, c.total)}</div>`;
    }
    const written = c.docs.filter(d => d.isSpecs ? c.caps.length > 0 : d.files.length > 0).length;
    h += `<div class="stats">${stat(`${c.done}/${c.total}`, 'tasks', 'h-green')}${stat(c.caps.length, c.caps.length === 1 ? 'spec' : 'specs', 'h-accent')}${stat(`${written}/${c.docs.length}`, 'documents', 'h-ink')}</div>`;

    // Out of date: which documents, and what changed in what they're written from.
    if (stale?.length && this.syncing?.(c)) {
      h += `<div class="callout"><div class="head"><span class="spin small"></span>Claude Code is updating it</div><p class="muted">It is told to say when it is done; then it is checked (openspec validate) and marked in sync. Done but still shown here?</p>`
        + `<div class="actions">${button('lazyspec.syncDone', 'It is done: check and mark', [target], false)}</div></div>`;
    } else if (stale?.length) {
      h += `<div class="callout"><div class="head">${icon('warning')}Out of date</div>`;
      for (const st of stale) {
        h += `<p><b>${esc(st.doc.title)}</b> <span class="muted">is older than:</span></p>`;
        for (const d of st.diffs.slice(0, 8)) {
          const cls = { '+': 'add', '~': 'mod', '-': 'del' }[d.mark];
          h += `<div class="row static"><span class="${cls} mono">${d.mark}</span><span class="grow" title="${esc(d.file)}">${esc(d.file.replace(/^openspec\/changes\/[^/]+\//, ''))}${d.req ? ` <span class="muted">· ${esc(d.req)}</span>` : ''}</span></div>`;
        }
        if (st.diffs.length > 8) { h += `<div class="row static muted">... ${st.diffs.length - 8} more</div>`; }
      }
      const rv = revertPlan(p, c);
      h += '<div class="actions">' + button('lazyspec.syncNow', 'Update with the agent', [target], false) + button('lazyspec.markInSync', 'Mark in sync', [target])
        + (rv.files.length ? button('lazyspec.revertSource', 'Revert', [target]) : '') + '</div>'
        + (!rv.files.length && rv.cannot.length ? `<p class="note muted">No Revert: ${esc(rv.cannot[0])}.</p>` : '') + '</div>';
    }
    if (!c.archived) { h += this.reviewBox(p, [c], `change:${c.name}`, itemTitle(c), target); }
    if (c.taskGroups.length) {
      h += `<div class="section">${sectionTitle('Tasks', `${c.done}/${c.total}`, 'green')}`;
      for (const g of c.taskGroups) {
        const d = g.tasks.filter(t => t.done).length;
        const ico = progress(d, g.tasks.length);
        h += `${link(g.path, g.title || 'Tasks', g.line)}${ico}<span class="grow">${esc(g.title || 'Tasks')}</span><span class="mini">${meter(d, g.tasks.length)}</span><span class="n">${d}/${g.tasks.length}</span></a>`;
      }
      h += '</div>';
    }
    if (c.caps.length) {
      h += `<div class="section">${sectionTitle('Capabilities', c.caps.length, 'accent')}`;
      for (const cap of c.caps) {
        const n = [cap.added ? `<span class="add">+${cap.added}</span>` : '', cap.modified ? `<span class="mod">~${cap.modified}</span>` : '', cap.removed ? `<span class="del">-${cap.removed}</span>` : '', cap.renamed ? `${cap.renamed} renamed` : ''].filter(x => x).join(' ');
        const exists = p.specs.some(s => s.name === cap.name);
        h += `${link(cap.path, cap.name)}${icon('spec', 'tint h-accent')}<span class="grow">${esc(cap.name)} <span class="muted">${exists ? 'existing' : 'new'}</span></span><span class="n">${n}</span></a>`;
      }
      h += '</div>';
    }
    const why = section(readText(path.join(c.dir, 'proposal.md')), 'Why');
    if (why) { h += `<div class="section">${sectionTitle('Why', undefined, 'amber')}${clamp(`why:${c.dir}`, summary(why, 4000), 'why')}</div>`; }
    h += `<div class="section docs">${sectionTitle('Documents', `${written}/${c.docs.length}`, 'ink')}`;
    for (const d of c.docs) {
      if (d.isSpecs) {
        h += c.caps.length ? `<div class="row static">${icon('pass', 'ok')}<span class="grow">Delta specs</span><span class="n">${c.caps.length}</span></div>` : `<div class="row static off">${icon('circle')}<span class="grow">Delta specs</span><span class="n">not yet</span></div>`;
      } else if (d.files.length) {
        h += `${link(d.files[0], d.title || d.id)}${icon('pass', 'ok')}<span class="grow">${esc(d.title || d.id)}</span>${d.extra ? '<span class="n">not in the workflow</span>' : ''}</a>`;
      } else {
        h += `<div class="row static off">${icon('circle')}<span class="grow">${esc(d.title || d.id)}</span><span class="n">not yet</span></div>`;
      }
    }
    // The next document to write: by the agent, or from the template (not for delta specs).
    const next = c.archived ? null : c.docs.find(d => !d.extra && !(d.isSpecs ? c.caps.length : d.files.length)
      && d.requires.every(r => { const x = c.docs.find(y => y.id === r); return !x || (x.isSpecs ? c.caps.length : x.files.length); }));
    if (next) {
      const w = { root: p.root, name: c.name, doc: next.id };
      h += `<div class="next"><span class="muted">Next: <b>${esc(next.isSpecs ? 'Delta specs' : next.title || next.id)}</b></span><div class="actions">`
        + `<button class="btn" ${run('lazyspec.writeDoc', [{ ...w, how: 'agent' }])}>${icon('sparkle')}Write with the agent</button>`
        + (next.isSpecs ? '' : button('lazyspec.writeDoc', 'From the template', [{ ...w, how: 'template' }]))
        + '</div></div>';
    }
    h += '</div>';
    if (c.workflow.missing) { h += `<p class="note warn">Workflow '${esc(c.workflow.missing)}' not found: shown as spec-driven.</p>`; }
    else if (c.workflow.name !== 'spec-driven') { h += `<p class="note muted">Workflow ${esc(c.workflow.name)}</p>`; }
    return h;
  }

  private spec(s: Spec): string {
    const target = { type: 'spec', root: '', name: s.name, path: s.path };
    let h = header(s.platform ? 'book' : 'spec', itemTitle(s), `<span class="muted">${s.platform ? 'Platform' : 'Capability'}</span>`, `openspec/specs/${s.name}/spec.md`,
      `<button class="btn" ${run('lazyspec.read', [target])}>${icon('book')}Read</button>`,
      action('lazyspec.openFile', 'code', 'Source (the Markdown)', [s.path]) + action('lazyspec.exportItem', 'export', 'Export for the client...', [target]));
    h += `<div class="stats">${stat(s.reqs, s.reqs === 1 ? 'requirement' : 'requirements', 'h-accent')}${stat(s.scenarioCount, s.scenarioCount === 1 ? 'scenario' : 'scenarios', 'h-ink')}</div>`;
    if (s.purpose) { h += `<div class="section">${sectionTitle('Purpose', undefined, 'amber')}${clamp(`purpose:${s.path}`, summary(s.purpose, 4000))}</div>`; }
    if (s.requirements.length) {
      h += `<div class="section">${sectionTitle('Requirements', s.requirements.length, 'accent')}`;
      for (const r of s.requirements) { h += `${link(s.path, r.name, r.line)}<span class="grow">${esc(r.name)}</span><span class="n" title="scenarios">${r.scenarios.length}</span></a>`; }
      h += '</div>';
    }
    return h;
  }

  /** Review: what changed since the last commit (Review, Send for review) and the pull request (its state, Done). */
  private reviewBox(p: Project, changes: Change[], key: string, title: string, target: unknown): string {
    const r = this.reviewInfo?.(p, changes, key, title);
    if (!r || (!r.changed && !r.pr && !r.unsent)) { return ''; }
    // Merged and back on develop: that pull request is done - not shown (the Review page keeps the history).
    if (r.pr?.state === 'MERGED' && !r.onBranch) { r.pr = null; }
    if (!r.changed && !r.pr && !r.unsent) { return ''; }
    const staleHere = changes.filter(c => this.staleOf(p, c)?.length);
    let h = `<div class="section">${sectionTitle('Review', staleHere.length ? 'after Out of date' : undefined, staleHere.length ? 'ink' : 'accent')}`;
    if (r.changed) {
      h += `<div class="row static">${icon('edit', 'tint h-amber')}<span class="grow">${r.changed} file${r.changed === 1 ? '' : 's'} changed since the last commit</span></div>`
        + (staleHere.length ? `<div class="row static">${icon('warning', 'warn')}<span class="grow warn">Out of date first: ${esc(staleHere.map(c => itemTitle(c)).join(', '))} - update or mark it, then send</span></div>` : '')
        + `<div class="actions" style="margin:4px 0 6px">${button('lazyspec.review', 'Review the changes', [target], !!staleHere.length)}${staleHere.length ? '' : button('lazyspec.sendForReview', 'Send for review', [target])}</div>`;
    }
    if (r.unsent && !r.changed) {
      h += `<div class="row static">${icon('warning', 'warn')}<span class="grow">Saved on ${esc(r.branch)}, not on GitHub yet</span></div>`
        + `<div class="actions" style="margin:4px 0 6px">${button('lazyspec.sendForReview', 'Send for review', [target], false)}</div>`;
    }
    if (r.pr) {
      const pr = r.pr;
      const open = pr.threads.filter(t => !t.resolved).length;
      const who = (st: string) => [...new Set(pr.reviews.filter(x => x.state === st).map(x => x.author))].join(', ');
      const st = pr.state === 'MERGED' ? `merged${pr.mergedBy ? ` by ${pr.mergedBy}` : ''} - accepted`
        : pr.state === 'CLOSED' ? `closed without merging${pr.closedBy ? ` by ${pr.closedBy}` : ''} - fix it and send again`
          : pr.decision === 'CHANGES_REQUESTED' ? `changes requested by ${who('CHANGES_REQUESTED') || 'a reviewer'}`
            : pr.decision === 'APPROVED' ? `approved by ${who('APPROVED') || 'a reviewer'}` : 'waiting for review';
      const ck = pr.checks === 'pass' ? ' · checks passed' : pr.checks === 'fail' ? ' · checks failed' : pr.checks === 'pending' ? ' · checks running' : '';
      const bad = pr.state === 'CLOSED' || pr.decision === 'CHANGES_REQUESTED' || pr.checks === 'fail';
      const good = pr.state === 'MERGED' || pr.decision === 'APPROVED';
      h += `<a href="#" class="row" data-web="${esc(pr.url)}">${good ? icon('pass', 'ok') : bad ? icon('warning', 'warn') : icon('change', 'tint h-accent')}<span class="grow">Pull request #${pr.number} <span class="${bad ? 'warn' : 'muted'}">${esc(st)}${ck}</span></span><span class="n">GitHub</span></a>`;
      if (open) { h += `<div class="row static">${icon('warning', 'warn')}<span class="grow">${open} open comment${open === 1 ? '' : 's'}</span></div>`; }
      const acts = (pr.state !== 'MERGED' && (open || pr.reviews.length || pr.comments.length) ? button('lazyspec.feedback', 'See the feedback', [target], !bad) : '')
        + (pr.state === 'MERGED' && r.onBranch ? button('lazyspec.reviewDone', 'Done: back to develop', [target], false) : '');
      if (acts) { h += `<div class="actions" style="margin-top:4px">${acts}</div>`; }
    }
    return h + '</div>';
  }

  /** The project as a whole: how far the work is, by group or change, what is out of date, what changed lately. */
  private overview(p: Project): string {
    const active = (p.projectTasks ? [p.projectTasks] : []).concat(p.changes.filter(c => !c.archived));
    const archived = p.changes.filter(c => c.archived).length;
    const done = active.reduce((k, c) => k + c.done, 0), total = active.reduce((k, c) => k + c.total, 0);
    const stale = active.filter(c => this.staleOf(p, c)?.length);
    const by = (st: string) => active.filter(c => c.stage === st).length;
    const root = { root: p.root };
    const actions = action('lazyspec.newChange', 'sparkle', 'New Change...', []) + action('lazyspec.export', 'export', 'Export for the client...', [])
      + action('lazyspec.openConfig', 'settings', 'openspec/config.yaml', [root]);
    const meta = [`<span class="pill draft">${by('Draft')} draft</span>`, `<span class="pill on">${by('In Progress')} in progress</span>`, `<span class="pill done">${by('Completed')} completed</span>`].join('');
    let h = header('checklist', p.name, meta, 'openspec/', '', actions);
    if (total) {
      const pct = Math.round((100 * done) / total);
      h += `<div class="progress"><div class="line"><span>${done} of ${total} tasks</span><span>${pct}%</span></div>${meter(done, total)}</div>`;
    }
    h += `<div class="stats">${stat(active.length, active.length === 1 ? 'change' : 'changes', 'h-accent')}${stat(`${done}/${total}`, 'tasks', 'h-green')}`
      + `${stat(p.specs.length, p.specs.length === 1 ? 'spec' : 'specs', 'h-accent')}${stat(archived, 'archived', 'h-ink')}${stale.length ? stat(stale.length, 'out of date', 'warn') : ''}</div>`;
    const changeRow = (c: Change) => `<a href="#" class="row" ${go({ kind: 'change', dir: c.dir })}>${c.stage === 'Completed' ? icon('pass', 'ok') : progress(c.done, c.total)}<span class="grow">${esc(itemTitle(c))}</span><span class="mini">${meter(c.done, c.total)}</span><span class="n">${c.done}/${c.total}</span></a>`;
    if (stale.length) {
      h += `<div class="section">${sectionTitle('Out of date', stale.length, 'amber')}` + stale.map(c => `<a href="#" class="row" ${go({ kind: 'change', dir: c.dir })}>${icon('warning', 'warn')}<span class="grow">${esc(itemTitle(c))}</span></a>`).join('')
        + `<div class="actions" style="margin-top:6px">${button('lazyspec.syncAllNow', 'Update with the agent', [], false)}</div></div>`;
    }
    // Review after Out of date: the documents agree first, then they go out.
    h += this.reviewBox(p, active, 'all', p.name, { all: p.root });
    if (p.grouping) {
      const groups = p.groups();
      h += `<div class="section">${sectionTitle(p.config.groupPlural || 'Groups', groups.length, 'accent')}`;
      if (p.projectTasks) { h += changeRow(p.projectTasks); }
      for (const g of groups) {
        h += `<a href="#" class="row" ${go({ kind: 'group', id: g.id })}>${progress(g.done, g.total)}<span class="grow">${esc(p.groupTitle(g.id))} <span class="muted">${g.changes.length} ${g.changes.length === 1 ? 'change' : 'changes'}</span></span><span class="mini">${meter(g.done, g.total)}</span><span class="n">${g.done}/${g.total}</span></a>`;
      }
      h += '</div>';
    } else if (active.length) {
      h += `<div class="section">${sectionTitle('Changes', active.length, 'accent')}${active.map(changeRow).join('')}</div>`;
    }
    const recent = [...active].filter(c => c.modified).sort((a, b) => b.modified - a.modified).slice(0, 5);
    if (recent.length) {
      h += `<div class="section">${sectionTitle('Changed lately', undefined, 'ink')}` + recent.map(c => `<a href="#" class="row" ${go({ kind: 'change', dir: c.dir })}>${icon('change', 'tint h-ink')}<span class="grow">${esc(itemTitle(c))}</span><span class="n">${esc(ago(c.modified))}</span></a>`).join('') + '</div>';
    }
    if (!active.length) { h += `<div class="actions" style="margin-top:12px">${button('lazyspec.newChange', 'New Change...', [], false)}</div>`; }
    return h;
  }

  private group(p: Project, id: string): string {
    const g = p.groups().find(x => x.id === id);
    const changes = g ? g.changes : [];
    const d = p.groupDef(id);
    const done = g ? g.done : 0, total = g ? g.total : 0;
    const note = !id ? 'without x-group in .openspec.yaml' : !d ? 'not in openspec/config.yaml groups:' : '';
    let actions = '';
    if (id) { actions += action('lazyspec.exportItem', 'export', `Export this ${p.config.groupLabel.toLowerCase()}...`, [{ type: 'group', root: p.root, name: id }]); }
    if (p.config.groups.length) { actions += action('lazyspec.exportGroups', 'layers', `Export ${p.config.groupPlural.toLowerCase()}...`, [{ root: p.root, preselect: id ? [id] : [] }]); }
    actions += action('lazyspec.openConfig', 'settings', 'openspec/config.yaml', [{ root: p.root }]);
    let h = header('layers', p.groupTitle(id), `<span class="muted">${esc(p.config.groupLabel)}</span>${note ? `<span class="warn">${esc(note)}</span>` : ''}`, '',
      `<button class="btn" ${run('lazyspec.read', [{ type: 'group', root: p.root, name: id }])}>${icon('book')}Read</button>`
      + (changes.length ? `<button class="btn secondary" title="openspec validate --strict, each of its changes" ${run('lazyspec.validateItem', [{ type: 'group', root: p.root, name: id }])}>${icon('pass')}Validate all</button>` : ''), actions);
    if (d?.description) { h += `<div style="margin-top:10px">${clamp(`group:${p.root}:${id}`, d.description)}</div>`; }
    if (total) {
      const pct = Math.round((100 * done) / total);
      h += `<div class="progress"><div class="line"><span>${done} of ${total} tasks</span><span>${pct}%</span></div>${meter(done, total)}</div>`;
    }
    h += `<div class="stats">${stat(changes.length, changes.length === 1 ? 'change' : 'changes', 'h-accent')}${stat(`${done}/${total}`, 'tasks', 'h-green')}</div>`;
    // Its out-of-date changes, as the overview shows them.
    const stale = changes.filter(c => this.staleOf(p, c)?.length);
    if (stale.length) {
      h += `<div class="callout"><div class="head">${icon('warning')}Out of date <span class="muted" style="font-weight:400">${stale.length} ${stale.length === 1 ? 'change' : 'changes'}</span></div>`
        + stale.map(c => `<a href="#" class="row" ${go({ kind: 'change', dir: c.dir })}><span class="grow">${esc(itemTitle(c))} <span class="muted">${esc((this.staleOf(p, c) || []).map(s => s.doc.title).join(', '))}</span></span></a>`).join('')
        + `<div class="actions">${button('lazyspec.syncAllNow', 'Update with the agent', [{ root: p.root }], false)}</div></div>`;
    }
    // Review after Out of date: the documents agree first, then they go out.
    if (id !== undefined && changes.length) { h += this.reviewBox(p, changes, `group:${id}`, p.groupTitle(id), { type: 'group', root: p.root, name: id }); }
    if (d?.requires.length) { h += `<div class="section">${sectionTitle('Requires', undefined, 'amber')}` + d.requires.map(r => `<a href="#" class="row" ${go({ kind: 'group', id: r })}>${icon('arrow')}<span class="grow">${esc(p.groupTitle(r))}</span></a>`).join('') + '</div>'; }
    const by = p.config.groups.filter(x => id && x.requires.includes(id));
    if (by.length) { h += `<div class="section">${sectionTitle('Required by', undefined, 'amber')}` + by.map(x => `<a href="#" class="row" ${go({ kind: 'group', id: x.id })}>${icon('layers', 'tint h-accent')}<span class="grow">${esc(p.groupTitle(x.id))}</span></a>`).join('') + '</div>'; }
    h += `<div class="section">${sectionTitle('Changes', changes.length, 'accent')}`;
    for (const c of changes) {
      const ico = c.stage === 'Completed' ? icon('pass', 'ok') : progress(c.done, c.total);
      h += `<a href="#" class="row" ${go({ kind: 'change', dir: c.dir })}>${ico}<span class="grow">${esc(itemTitle(c))}</span><span class="mini">${meter(c.done, c.total)}</span><span class="n">${c.done}/${c.total}</span></a>`;
    }
    h += '</div>';
    const caps = new Map<string, number>(), capFile = new Map<string, string>();
    for (const c of changes) { for (const cap of c.caps) { caps.set(cap.name, (caps.get(cap.name) || 0) + 1); if (!capFile.has(cap.name)) { capFile.set(cap.name, cap.path); } } }
    // A capability: its spec in the Scope when there is one, else the change's delta spec.
    const capRow = (k: string) => {
      const s = p.specs.find(x => x.name === k);
      const inner = `${icon('spec', 'tint h-accent')}<span class="grow">${esc(k)}</span>${caps.get(k)! > 1 ? `<span class="n">${caps.get(k)} changes</span>` : ''}`;
      return s ? `<a href="#" class="row" ${go({ kind: 'spec', path: s.path })}>${inner}</a>` : `${link(capFile.get(k)!, k)}${inner}</a>`;
    };
    if (caps.size) { h += `<div class="section">${sectionTitle('Capabilities', caps.size, 'accent')}` + [...caps.keys()].sort().map(capRow).join('') + '</div>'; }
    const deps = p.groupDependencies(id);
    if (deps.length) {
      h += `<div class="section">${sectionTitle(`On other ${p.config.groupPlural.toLowerCase()}`, undefined, 'amber')}`;
      let last = '';
      for (const x of deps) {
        if (x.change.name !== last) { h += `<a href="#" class="row" ${go({ kind: 'change', dir: x.change.dir })}><span class="grow"><b>${esc(itemTitle(x.change))}</b></span></a>`; }
        h += `<div class="row static" style="padding-left:16px">${icon('arrow')}<span class="grow"><a href="#" class="lnk" ${go({ kind: 'change', dir: x.on.dir })}>${esc(itemTitle(x.on))}</a> <a href="#" class="lnk muted" ${go({ kind: 'group', id: x.on.group })}>${esc(p.groupTitle(x.on.group))}</a></span></div>`;
        last = x.change.name;
      }
      h += '</div>';
    }
    return h;
  }
}
