// Details: the selected change, spec or group, as LazySpec's details pane - a header with what it is and its
// actions, its counts, what is out of date, tasks by group, capabilities, why, documents; a group's description,
// what it requires, its changes and dependencies. In VS Code's own look (ui.ts).

import * as path from 'path';
import * as vscode from 'vscode';
import { Change, itemTitle, Project, readText, section, Spec } from './model';
import { StaleDoc } from './ops';
import { BASE_CSS, esc, icon, meter, progress } from './ui';

export type Selected =
  | { kind: 'change'; project: Project; change: Change }
  | { kind: 'spec'; project: Project; spec: Spec }
  | { kind: 'group'; project: Project; id: string }
  | null;

function link(file: string, label: string, line = 0, cls = 'row'): string {
  return `<a href="#" class="${cls}" data-open="${esc(file)}" data-line="${line}" data-text="${line ? esc(label) : ''}">`;
}
function run(command: string, args: unknown[] = []): string {
  return `data-run="${esc(command)}" data-args="${esc(JSON.stringify(args))}"`;
}
/** A link to another item, shown here in Details: a group, a change or a spec. */
function go(target: { kind: 'group'; id: string } | { kind: 'change'; dir: string } | { kind: 'spec'; path: string }): string {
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
<div class="tools">${primary}${actions}</div></header>`;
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
  /** Where a link in Details came from, for Back. */
  private history: NonNullable<Selected>[] = [];
  constructor(private readonly staleOf: (p: Project, c: Change) => StaleDoc[] | undefined, private readonly version = '') { }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    view.webview.options = { enableScripts: true, enableCommandUris: false };
    view.webview.onDidReceiveMessage(m => {
      if (m.open) { void vscode.commands.executeCommand('lazyspec.openAt', m.open, m.line || 0, m.text || ''); }
      if (m.run) { void vscode.commands.executeCommand(m.run, ...(m.args || [])); }
      if (m.go) { this.go(m.go); }
      if (m.back) { const b = this.history.pop(); if (b) { this.selected = b; this.render(); } }
      if (m.web === 'https://netmedia.agency') { void vscode.env.openExternal(vscode.Uri.parse(m.web)); }
      // Tab / Shift+Tab here: the next pane (round to the Scope), the previous one (Undo).
      if (m.pane) { void vscode.commands.executeCommand(m.pane === 'prev' ? 'lazyspec.focusUndo' : 'lazyspec.focusScope'); }
    });
    this.render();
  }
  show(sel: Selected): void { this.selected = sel; this.history = []; this.render(); }
  /** A link in Details: the group, change or spec, in the same project; Back returns. */
  private go(t: { kind: string; id?: string; dir?: string; path?: string }): void {
    const cur = this.selected;
    if (!cur) { return; }
    const p = cur.project;
    let next: Selected = null;
    if (t.kind === 'group') { next = { kind: 'group', project: p, id: t.id || '' }; }
    else if (t.kind === 'change') { const c = p.changes.find(x => x.dir === t.dir); if (c) { next = { kind: 'change', project: p, change: c }; } }
    else if (t.kind === 'spec') { const s = p.specs.find(x => x.path === t.path); if (s) { next = { kind: 'spec', project: p, spec: s }; } }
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
    const s = this.selected;
    let body = `<div class="empty">${icon('spec')}<div>Select a change, a group or a spec<br>in the Plan or the Scope.</div></div>`;
    let title = '';
    if (s?.kind === 'change') { body = this.change(s.project, s.change); title = itemTitle(s.change); }
    else if (s?.kind === 'spec') { body = this.spec(s.spec); title = itemTitle(s.spec); }
    else if (s?.kind === 'group') { body = this.group(s.project, s.id); title = s.project.groupTitle(s.id); }
    this.view.description = title;
    this.view.webview.html = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>${CSS}</style></head><body><main>${this.history.length && s ? `<a href="#" class="back" data-back="1">${icon('arrow', 'flip')}Back</a>` : ''}${body}</main>
<footer><div class="brand"><div><span class="dot"></span><span class="name">LazySpec</span> <span class="muted">${esc(this.version)} by</span> <span class="nm">Netmedia</span></div>
<div class="muted"><a href="#" data-web="https://netmedia.agency" title="https://netmedia.agency">netmedia.agency</a> · <a href="#" class="keys" ${run('lazyspec.help')}><b>?</b>help and keys</a></div></div></footer>
<script>
const vscode = acquireVsCodeApi();
document.addEventListener('click', e => {
  const a = e.target.closest('[data-open]');
  if (a) { e.preventDefault(); vscode.postMessage({ open: a.dataset.open, line: Number(a.dataset.line), text: a.dataset.text }); return; }
  const k = e.target.closest('[data-back]');
  if (k) { e.preventDefault(); vscode.postMessage({ back: 1 }); return; }
  const g = e.target.closest('[data-go]');
  if (g) { e.preventDefault(); vscode.postMessage({ go: JSON.parse(g.dataset.go) }); return; }
  const w = e.target.closest('[data-web]');
  if (w) { e.preventDefault(); vscode.postMessage({ web: w.dataset.web }); return; }
  const b = e.target.closest('[data-run]');
  if (b) { e.preventDefault(); vscode.postMessage({ run: b.dataset.run, args: JSON.parse(b.dataset.args) }); }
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
      `<button class="btn" ${run('lazyspec.read', [target])}>${icon('book')}Read</button>`, actions);

    if (c.total) {
      const pct = Math.round((100 * c.done) / c.total);
      h += `<div class="progress"><div class="line"><span>${c.done} of ${c.total} tasks</span><span>${pct}%</span></div>${meter(c.done, c.total)}</div>`;
    }
    const written = c.docs.filter(d => d.isSpecs ? c.caps.length > 0 : d.files.length > 0).length;
    h += `<div class="stats">${stat(`${c.done}/${c.total}`, 'tasks', 'h-green')}${stat(c.caps.length, c.caps.length === 1 ? 'spec' : 'specs', 'h-accent')}${stat(`${written}/${c.docs.length}`, 'documents', 'h-ink')}</div>`;

    // Out of date: which documents, and what changed in what they're written from.
    if (stale?.length) {
      h += `<div class="callout"><div class="head">${icon('warning')}Out of date</div>`;
      for (const st of stale) {
        h += `<p><b>${esc(st.doc.title)}</b> <span class="muted">is older than:</span></p>`;
        for (const d of st.diffs.slice(0, 8)) {
          const cls = { '+': 'add', '~': 'mod', '-': 'del' }[d.mark];
          h += `<div class="row static"><span class="${cls} mono">${d.mark}</span><span class="grow" title="${esc(d.file)}">${esc(d.file.replace(/^openspec\/changes\/[^/]+\//, ''))}${d.req ? ` <span class="muted">· ${esc(d.req)}</span>` : ''}</span></div>`;
        }
        if (st.diffs.length > 8) { h += `<div class="row static muted">... ${st.diffs.length - 8} more</div>`; }
      }
      h += '<div class="actions">' + button('lazyspec.sync', 'Update with the agent...', [target], false) + button('lazyspec.markInSync', 'Mark in sync', [target]) + '</div></div>';
    }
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
    if (why) { h += `<div class="section">${sectionTitle('Why', undefined, 'amber')}<p class="why">${esc(summary(why))}</p></div>`; }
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
    if (s.purpose) { h += `<div class="section">${sectionTitle('Purpose', undefined, 'amber')}<p>${esc(summary(s.purpose))}</p></div>`; }
    if (s.requirements.length) {
      h += `<div class="section">${sectionTitle('Requirements', s.requirements.length, 'accent')}`;
      for (const r of s.requirements) { h += `${link(s.path, r.name, r.line)}<span class="grow">${esc(r.name)}</span><span class="n" title="scenarios">${r.scenarios.length}</span></a>`; }
      h += '</div>';
    }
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
      `<button class="btn" ${run('lazyspec.read', [{ type: 'group', root: p.root, name: id }])}>${icon('book')}Read</button>`, actions);
    if (d?.description) { h += `<p style="margin-top:10px">${esc(d.description)}</p>`; }
    if (total) {
      const pct = Math.round((100 * done) / total);
      h += `<div class="progress"><div class="line"><span>${done} of ${total} tasks</span><span>${pct}%</span></div>${meter(done, total)}</div>`;
    }
    h += `<div class="stats">${stat(changes.length, changes.length === 1 ? 'change' : 'changes', 'h-accent')}${stat(`${done}/${total}`, 'tasks', 'h-green')}</div>`;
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
