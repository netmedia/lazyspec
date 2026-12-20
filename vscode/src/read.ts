// Read: a spec, a change, several changes or groups as one, formatted - a tab per document, as LazySpec's Read.
// Its tasks, requirements, scenarios and sections are items: click one (Ctrl/Cmd: several), then edit, delete,
// tick, or hand them to the agent; Source opens the Markdown itself.

import * as path from 'path';
import * as vscode from 'vscode';
import { Change, Entry, fileTitle, itemTitle, Project, readText, searchIndex, Spec } from './model';
import { BASE_CSS, esc, icon } from './ui';
import { linkTarget, Part, slug, Tab } from './links';
import { changeStories, hasStories, overviewPage, parseStories, storyHeading, storyKey, storyPageWithRefs } from './stories';
import { isStoryChange, storyFiles } from './links-stories';
export { linkTarget, slug };

export type ReadTarget =
  | { kind: 'spec'; project: Project; spec: Spec }
  | { kind: 'change'; project: Project; change: Change }
  | { kind: 'bundle'; project: Project; title: string; changes: Change[]; id?: string; groups?: string[] };



export interface ReadActions {
  edit(e: Entry): unknown;
  remove(es: Entry[]): unknown;
  toggle(e: Entry): unknown;
  agent(es: Entry[]): unknown;
  exportTarget(t: ReadTarget): unknown;
}


/** The tabs: a spec's file; a change's documents in its workflow's order; several changes: a tab per kind of
 *  document, each change's part under its title (the documents no workflow names last). */
export function readTabs(t: ReadTarget): Tab[] {
  if (t.kind === 'spec') {
    // A living spec of stories: each requirement as its story page.
    const st = hasStories(readText(t.spec.path)) ? parseStories(t.spec.path) : [];
    if (st.length) { return [{ title: 'Stories', parts: st.map((s, i) => { const pg = storyPageWithRefs(s, i + 1, null); return { file: storyKey(t.spec.dir, s.id || String(i)), heading: '', md: pg.md, refs: pg.refs }; }) }, { title: 'Spec', parts: [{ file: t.spec.path, heading: '' }] }]; }
    return [{ title: 'Spec', parts: [{ file: t.spec.path, heading: '' }] }];
  }
  if (t.kind === 'change' && isStoryChange(t.change)) { return storyTabs([t.change]); }
  if (t.kind === 'bundle' && t.changes.length && t.changes.every(isStoryChange)) { return storyTabs(t.changes); }
  const changes = t.kind === 'change' ? [t.change] : t.changes;
  const many = changes.length > 1;
  const order: string[] = [];
  for (const extra of [false, true]) { for (const c of changes) { for (const d of c.docs) { if (d.extra === extra && !order.includes(d.id)) { order.push(d.id); } } } }
  const tabs: Tab[] = [];
  for (const id of order) {
    const parts: Part[] = [];
    let title = '';
    for (const c of changes) {
      const d = c.docs.find(x => x.id === id);
      if (!d) { continue; }
      title = d.isSpecs ? 'Specs' : d.title;
      if (d.isSpecs) { for (const cap of c.caps) { parts.push({ file: cap.path, heading: many ? `${itemTitle(c)} · ${cap.name}` : cap.name }); } }
      else {
        for (const f of d.files) {
          // Several files (stories.md and stories/*.md): each under its title.
          const name = d.files.length > 1 ? fileTitle(f) || path.relative(c.dir, f).replace(/\\/g, '/') : '';
          parts.push({ file: f, heading: many ? itemTitle(c) + (name ? ` · ${name}` : '') : name });
        }
      }
    }
    if (parts.length) { tabs.push({ title: many || title === 'Specs' ? `${title} (${parts.length})` : title, parts }); }
  }
  return tabs;
}
/** A story change: Stories first (the brief and the story list, then each story's page), the tasks and the other
 *  documents, the technical ones (Specs, Models, Research, Design) last. */
function storyTabs(changes: Change[]): Tab[] {
  const many = changes.length > 1;
  // Stories: each change's main page (its brief and story list), then its stories - each under its own header.
  const parts: Part[] = [];
  for (const c of changes) {
    const f = storyFiles(c); const st = changeStories(f);
    parts.push({ file: storyKey(c.dir, 'overview'), heading: itemTitle(c), md: overviewPage(st, f), src: f.brief, icon: 'layers' });
    st.forEach((s, i) => {
      const pg = storyPageWithRefs(s, i + 1, f);
      parts.push({ file: storyKey(c.dir, s.id || String(i)), heading: storyHeading(s, i + 1), md: pg.md, src: s.file, icon: 'book', refs: pg.refs, edit: { file: s.file, at: s.line } });
    });
  }
  const tabs: Tab[] = [{ title: 'Stories', parts }];
  // The other documents, a tab each (one part per change), the technical ones last.
  const tech = ['brief', 'proposal', 'models', 'research', 'design'];
  const ids: string[] = [];
  for (const c of changes) { for (const d of c.docs) { if (!ids.includes(d.id)) { ids.push(d.id); } } }
  const specsId = changes.flatMap(c => c.docs).find(d => d.isSpecs)?.id || 'specs';
  const order = [...ids.filter(i => i !== specsId && !tech.includes(i)), specsId, ...tech.filter(i => ids.includes(i))];
  for (const id of order) {
    const ps: Part[] = []; let title = '';
    for (const c of changes) {
      const d = c.docs.find(x => x.id === id);
      if (!d) { continue; }
      title = d.isSpecs ? 'Specs' : d.title;
      if (d.isSpecs) { ps.push(...c.caps.map(cap => ({ file: cap.path, heading: many ? `${itemTitle(c)} · ${cap.name}` : cap.name }))); }
      else { ps.push(...d.files.map(file => ({ file, heading: many ? itemTitle(c) : '' }))); }
    }
    if (ps.length) { tabs.push({ title: title === 'Specs' || many ? `${title} (${ps.length})` : title, parts: ps }); }
  }
  return tabs;
}
export function readTitle(t: ReadTarget): string {
  return t.kind === 'spec' ? itemTitle(t.spec) : t.kind === 'change' ? itemTitle(t.change) : t.title;
}

export class ReadPanel {
  private static panels = new Map<string, ReadPanel>();
  /** The last page drawn (the tests run its script in a browser). */
  static lastHtml = '';
  private tab = 0;
  private entries: Entry[] = [];

  static show(target: ReadTarget, actions: ReadActions, at?: { file: string; line: number; anchor?: string }) {
    const key = ReadPanel.keyOf(target);
    let p = ReadPanel.panels.get(key);
    if (!p) {
      const panel = vscode.window.createWebviewPanel('lazyspec.read', readTitle(target), vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [vscode.Uri.file(target.project.root)] });
      p = new ReadPanel(panel, target, actions, key);
      ReadPanel.panels.set(key, p);
    } else { p.panel.reveal(); }
    if (at) { const i = readTabs(p.target).findIndex(t => t.parts.some(x => x.file === at.file)); if (i >= 0) { p.tab = i; } }
    void p.render(at);
  }
  /** Back from the editor a story page opened (Escape): the page shown again, where it was; saved: read again. */
  static back(key: string, saved: boolean) {
    const p = ReadPanel.panels.get(key);
    if (!p) { return; }
    p.panel.reveal();
    if (saved) { void vscode.commands.executeCommand('lazyspec.refresh'); } else { void p.render(); }
  }
  /** After the files changed: every Read again, from the reloaded projects. */
  static refreshAll(find: (t: ReadTarget) => ReadTarget | null) {
    for (const p of [...ReadPanel.panels.values()]) {
      const t = find(p.target);
      if (!t) { p.panel.dispose(); continue; }
      p.target = t;
      void p.render();
    }
  }
  static keyOf(t: ReadTarget): string {
    if (t.kind === 'spec') { return `spec:${t.spec.path}`; }
    if (t.kind === 'change') { return `change:${t.change.dir}`; }
    return `bundle:${t.project.root}:${t.changes.map(c => c.name).join(',')}`;
  }

  private constructor(private readonly panel: vscode.WebviewPanel, private target: ReadTarget, private readonly actions: ReadActions, private readonly key: string) {
    panel.onDidDispose(() => ReadPanel.panels.delete(key));
    panel.webview.onDidReceiveMessage(m => this.onMessage(m));
  }

  private onMessage(m: { cmd: string; tab?: number; ids?: number[]; file?: string; line?: number; href?: string }) {
    const sel = (m.ids || []).map(i => this.entries[i]).filter(e => e);
    switch (m.cmd) {
      case 'tab': this.tab = m.tab || 0; void this.render(); break;
      case 'write': if (this.target.kind === 'change') { void vscode.commands.executeCommand('lazyspec.writeDoc', { root: this.target.project.root, name: this.target.change.name, how: m.href || undefined }); } break;
      case 'edit': if (sel[0]) { void this.actions.edit(sel[0]); } break;
      case 'editAt': if (m.file) { void vscode.commands.executeCommand('lazyspec.openAtLine', m.file, m.line || 0, this.key); } break;
      case 'find': void vscode.commands.executeCommand('lazyspec.find'); break;
      case 'delete': if (sel.length) { void this.actions.remove(sel); } break;
      case 'toggle': for (const e of sel.filter(x => x.kind === 'task')) { void this.actions.toggle(e); } break;
      case 'agent': if (sel.length) { void this.actions.agent(sel); } break;
      case 'source': {
        const tab = readTabs(this.target)[this.tab];
        const file = m.file || sel[0]?.path || tab?.parts.find(x => !x.md)?.file;
        if (file) { void vscode.commands.executeCommand('lazyspec.openFile', file, m.line || sel[0]?.line || 0); }
        break;
      }
      case 'export': void this.actions.exportTarget(this.target); break;
      case 'refresh': void vscode.commands.executeCommand('lazyspec.refresh'); break;
      case 'link': {
        // A link: within the panel when it shows the file (its tab, at the anchor); else the document; else the browser.
        const to = linkTarget(readTabs(this.target), m.file || '', m.href || '');
        if (to.kind === 'external') { void vscode.env.openExternal(vscode.Uri.parse(to.url)); }
        else if (to.kind === 'open') { void vscode.commands.executeCommand('lazyspec.openDocument', to.file); }
        else if (to.tab === this.tab) { void this.panel.webview.postMessage({ cmd: 'goto', file: to.file, anchor: to.anchor }); }
        else { this.tab = to.tab; void this.render({ file: to.file, line: 0, anchor: to.anchor }); }
        break;
      }
    }
  }

  private async renderMarkdown(text: string): Promise<string> {
    try {
      const html = await vscode.commands.executeCommand<string>('markdown.api.render', text);
      if (typeof html === 'string') { return html; }
    } catch { /* the built-in Markdown extension is off: as text */ }
    return `<pre>${esc(text)}</pre>`;
  }

  private async render(at?: { file: string; line: number; anchor?: string }) {
    const t = this.target;
    const tabs = readTabs(t);
    if (this.tab >= tabs.length) { this.tab = 0; }
    this.panel.title = readTitle(t);
    // The items of the files shown: the same as find's (tasks, requirements, scenarios, sections), and those a
    // story page shows (its refs: in the spec, tasks.md and design.md).
    const shown = tabs[this.tab]?.parts || [];
    const files = new Set(shown.flatMap(p => [p.file, ...(p.refs || []).map(r => r.file), ...(p.edit ? [p.edit.file] : [])]));
    this.entries = searchIndex(t.project, true).filter(e => files.has(e.path));
    const itemsByFile: Record<string, Record<number, number>> = {};
    this.entries.forEach((e, i) => { (itemsByFile[e.path] ||= {})[e.line] = i; });
    // A story page: its lines (0-based, as data-line) → the line of the file each comes from (a click opens it
    // there) and the item it shows (-1: none; Ctrl+click selects it); its heading → its requirement.
    type At = { i: number; f: string; l: number };
    const pageItems: Record<string, Record<number, At>> = {}, headItems: Record<string, At> = {};
    for (const p of shown) {
      for (const r of p.refs || []) { (pageItems[p.file] ||= {})[r.line] = { i: itemsByFile[r.file]?.[r.at] ?? -1, f: r.file, l: r.src }; }
      if (p.edit) { headItems[p.file] = { i: itemsByFile[p.edit.file]?.[p.edit.at] ?? -1, f: p.edit.file, l: p.edit.at }; }
    }
    let body = '';
    for (const part of tabs[this.tab]?.parts || []) {
      let html = await this.renderMarkdown(part.md ?? readText(part.file));
      // Pictures next to the document.
      html = html.replace(/(<img[^>]*\ssrc=")(?![a-z]+:|data:|#)([^"]+)"/gi, (_m, pre, src) => `${pre}${this.panel.webview.asWebviewUri(vscode.Uri.file(path.resolve(path.dirname(part.file), decodeURIComponent(src))))}"`);
      const src = part.src ?? (part.md === undefined ? part.file : '');
      const h = headItems[part.file];
      const name = h ? `<span class="name edit-head"${h.i >= 0 ? ` data-item="${h.i}"` : ''} data-at-file="${esc(h.f)}" data-at-line="${h.l}" title="Edit the story (its requirement)">${esc(part.heading)}</span>` : `<span class="name" title="${esc(src || part.heading)}">${esc(part.heading)}</span>`;
      body += `<section class="part${part.refs ? ' story' : ''}" data-file="${esc(part.file)}">${part.heading ? `<div class="part-head">${icon(part.icon || 'file')}${name}${src ? `<a href="#" class="src" data-src="${esc(src)}">${icon('code')}Source</a>` : ''}</div>` : ''}${html}</section>`;
    }
    if (!body) {
      const w = t.kind === 'change' && !t.change.archived;
      body = `<div class="empty">${icon('file')}<div>Nothing written yet.</div>${w ? `<div class="actions"><button class="btn" data-write="agent">${icon('sparkle')}Write with the agent</button><button class="btn secondary" data-write="">Other ways...</button></div>` : ''}</div>`;
    }
    const tabsHtml = tabs.map((x, i) => `<button class="tab${i === this.tab ? ' on' : ''}" data-tab="${i}" role="tab" aria-selected="${i === this.tab}">${esc(x.title)}</button>`).join('');
    const items = JSON.stringify(itemsByFile);
    const pageMap = JSON.stringify(pageItems);
    const kinds = JSON.stringify(this.entries.map(e => ({ kind: e.kind, done: e.done })));
    const jump = at ? JSON.stringify(at) : 'null';
    // The item actions (off until an item is picked) and the page's own, as an action bar.
    const act = (name: string, ico: string, label: string, title: string) => `<button class="act label" data-act="${name}" disabled title="${esc(title)}">${icon(ico)}<span>${esc(label)}</span></button>`;
    const tool = (name: string, ico: string, title: string) => `<button class="act" data-act="${name}" title="${esc(title)}" aria-label="${esc(title)}">${icon(ico)}</button>`;
    this.panel.webview.html = ReadPanel.lastHtml = `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${this.panel.webview.cspSource} https: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline';">
<style>${BASE_CSS}
body { font-family: var(--vscode-markdown-font-family, var(--vscode-font-family)); font-size: calc(var(--vscode-markdown-font-size, 14px) * var(--z, 1)); line-height: var(--vscode-markdown-line-height, 1.6); background: var(--vscode-editor-background); }
.bar { position: sticky; top: 0; z-index: 3; background: var(--vscode-editor-background); border-bottom: 1px solid var(--vscode-panel-border); font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); line-height: normal; }
.bar-in, .page { max-width: 1120px; margin: 0 auto; padding: 0 16px; }
.head { display: flex; align-items: center; gap: 8px; padding-top: 14px; }
.head h1 { font-size: 1.15em; font-weight: 600; margin: 0; flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; border: none; padding: 0; }
.ro { flex: none; display: inline-flex; align-items: center; gap: 5px; padding: 1px 8px; border-radius: 10px; font-size: .85em; color: var(--vscode-descriptionForeground); border: 1px solid var(--vscode-panel-border); }
.ro .ico { width: 13px; height: 13px; }
.tabs { display: flex; flex-wrap: wrap; gap: 0 2px; margin: 6px 0 0 -10px; }
.tab { position: relative; background: none; border: none; color: var(--vscode-panelTitle-inactiveForeground, var(--vscode-descriptionForeground)); padding: 6px 10px 8px; cursor: pointer; font: inherit; }
.tab:hover, .tab.on { color: var(--vscode-panelTitle-activeForeground, var(--vscode-foreground)); }
.tab.on::after { content: ''; position: absolute; left: 10px; right: 10px; bottom: 0; height: 2px; border-radius: 1px; background: var(--nm-accent); }
.tools { display: flex; align-items: center; gap: 2px; height: 34px; margin-left: -4px; border-top: 1px solid var(--vscode-panel-border); }
.tools .hint { margin-left: auto; padding-left: 12px; color: var(--vscode-descriptionForeground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tools .hint b { color: var(--vscode-foreground); font-weight: 600; }
.page { padding-bottom: 80px; }
.stepnav { display: inline-flex; align-items: center; gap: 1px; margin-right: 6px; }
.stepnav[hidden] { display: none; }
.stepnav .act { font: inherit; color: inherit; justify-content: center; }
.stepnav .pos { min-width: 70px; text-align: center; color: var(--vscode-descriptionForeground); font-variant-numeric: tabular-nums; }
.part.cur > .part-head { border-left-color: var(--nm-green); box-shadow: 0 0 0 1px var(--vscode-focusBorder); }
.zoom { display: inline-flex; align-items: center; gap: 1px; }
.zoom .act { font: inherit; color: inherit; justify-content: center; }
.zoom .pct { min-width: 44px; font-variant-numeric: tabular-nums; }
.part { margin-top: 20px; }
.part-head { position: sticky; top: var(--bar, 0px); z-index: 2; display: flex; align-items: center; gap: 6px; margin: 0 -10px; padding: 5px 10px;
  background: var(--vscode-sideBarSectionHeader-background, var(--vscode-editorWidget-background)); border: 1px solid var(--vscode-sideBarSectionHeader-border, var(--vscode-panel-border)); border-left: 3px solid var(--nm-accent); border-radius: 3px;
  font-family: var(--vscode-font-family); font-size: var(--vscode-font-size); line-height: normal; }
.part-head > .ico { color: var(--nm-accent); }
.part-head .name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.part-head .src { margin-left: auto; display: inline-flex; align-items: center; gap: 4px; white-space: nowrap; }
h1, h2 { padding-bottom: .3em; border-bottom: 1px solid var(--vscode-textSeparator-foreground, var(--vscode-panel-border)); line-height: 1.25; }
h1 { font-size: 1.9em; margin: 22px 0 12px; } h2 { font-size: 1.45em; margin: 26px 0 12px; color: var(--nm-accent); } h3 { font-size: 1.2em; margin: 22px 0 8px; } h4 { font-size: 1.05em; margin: 18px 0 6px; }
code { font-family: var(--vscode-editor-font-family); font-size: .9em; background: var(--vscode-textCodeBlock-background); padding: 1px 5px; border-radius: 3px; }
pre { background: var(--vscode-textCodeBlock-background); padding: 12px 14px; border-radius: 4px; overflow: auto; }
pre code { background: none; padding: 0; }
table { border-collapse: collapse; margin: 12px 0; }
th, td { border: 1px solid var(--vscode-panel-border); padding: 4px 10px; text-align: left; vertical-align: top; }
th { background: var(--vscode-textCodeBlock-background); }
blockquote { border-left: 3px solid var(--vscode-textBlockQuote-border); background: var(--vscode-textBlockQuote-background); margin: 10px 0; padding: 4px 14px; }
hr { border: none; border-top: 1px solid var(--vscode-panel-border); }
.item { cursor: pointer; border-radius: 3px; position: relative; }
.item::before { content: ''; position: absolute; left: -12px; top: 3px; bottom: 3px; width: 2px; border-radius: 1px; background: transparent; }
.item:hover { background: var(--vscode-list-hoverBackground); }
.item:hover::before { background: var(--vscode-scrollbarSlider-hoverBackground); }
.item.sel { background: var(--vscode-list-inactiveSelectionBackground, var(--vscode-editor-selectionBackground)); }
.item.sel::before { background: var(--nm-accent); }
/* A story page: what it shows is editable - each part outlined on hover, a click edits it. */
section.story .item:hover:not(:has(.item:hover)) { outline: 1px dashed var(--vscode-focusBorder); outline-offset: 2px; }
section.story .item:hover:has(.item:hover) { background: none; }
section.story .item:hover:has(.item:hover)::before { background: transparent; }
section.story .item:hover:not(:has(.item:hover))::after { content: '✎ Edit'; position: absolute; right: 4px; top: 2px; font-family: var(--vscode-font-family); font-size: 11px; color: var(--vscode-textLink-foreground); }
.edit-head { cursor: pointer; border-radius: 3px; padding: 0 4px; margin-left: -4px; }
.edit-head:hover { background: var(--vscode-list-hoverBackground); outline: 1px dashed var(--vscode-focusBorder); }
/* A task: its checkbox in place of the bullet. Other list items (a story's, an open question) keep their mark. */
li.item.task { list-style: none; margin-left: -1.4em; padding-left: 4px; }
li.item input[type=checkbox] { appearance: none; width: 16px; height: 16px; margin: -3px 8px 0 0; vertical-align: middle; border-radius: 3px; cursor: pointer; display: inline-grid; place-content: center;
  border: 1px solid var(--vscode-checkbox-border, var(--vscode-panel-border)); background: var(--vscode-checkbox-background, transparent); }
li.item input[type=checkbox]:checked { background: var(--nm-green); border-color: var(--nm-green); }
li.item input[type=checkbox]:checked::after { content: ''; width: 8px; height: 4px; margin-top: -2px; border: solid #fff; border-width: 0 0 1.5px 1.5px; transform: rotate(-45deg); }
li.done-task { color: var(--vscode-descriptionForeground); }
.empty { display: flex; flex-direction: column; align-items: center; gap: 10px; padding: 60px 0; color: var(--vscode-descriptionForeground); }
.empty .ico { width: 32px; height: 32px; stroke-width: 1; opacity: .6; }
</style></head><body>
<div class="bar"><div class="bar-in">
<div class="head">${icon(t.kind === 'spec' ? 'spec' : t.kind === 'change' ? 'change' : 'layers', `tint h-${t.kind === 'spec' ? 'amber' : 'accent'}`)}<h1>${esc(readTitle(t))}</h1><span class="ro" title="This page only shows the documents. Click a task, requirement, scenario or section, then Edit opens it in the editor; Source opens the file.">${icon('book')}Read-only</span></div>
<div class="tabs" role="tablist">${tabsHtml}</div>
<div class="tools">
  ${act('edit', 'edit', 'Edit', 'Edit (Enter)')}
  ${act('toggle', 'check', 'Done', 'Done / not done (Space)')}
  ${act('agent', 'sparkle', 'Agent', 'The agent: change or write it again (A)')}
  ${act('delete', 'trash', 'Delete', 'Delete (Delete)')}
  <span class="hint" id="hint"></span>
  <span class="sep"></span>
  <span class="stepnav" id="nav" hidden><button class="act" data-step="-1" title="Previous story (Ctrl+Up): the start of this one first, when you are in it" aria-label="Previous story">&lsaquo;</button><span class="pos" id="pos"></span><button class="act" data-step="1" title="Next story (Ctrl+Down)" aria-label="Next story">&rsaquo;</button></span>
  <span class="zoom"><button class="act" data-zoom="out" title="Zoom out (Ctrl+mouse wheel, pinch)" aria-label="Zoom out">&minus;</button><button class="act pct" data-zoom="reset" id="pct" title="Back to 100%" aria-label="Reset zoom">100%</button><button class="act" data-zoom="in" title="Zoom in (Ctrl+mouse wheel, pinch)" aria-label="Zoom in">+</button></span>
  <span class="sep"></span>
  ${tool('source', 'code', 'Source (the Markdown itself)')}
  ${tool('export', 'export', 'Export for the client...')}
  ${tool('refresh', 'refresh', 'Refresh (read it again from openspec/)')}
</div></div></div>
<main class="page">
${body}
</main>
<script>
const vscode = acquireVsCodeApi();
const items = ${items};
const kinds = ${kinds};
const pageMap = ${pageMap};
const jump = ${jump};
let sel = [];
// The items: the rendered blocks whose source line is a task's, requirement's, scenario's or section's.
const els = [];
document.querySelectorAll('section.part').forEach(sec => {
  const map = items[sec.dataset.file] || {};
  // The innermost element first (a list and its first item share a line): each item on one element.
  const taken = new Set();
  [...sec.querySelectorAll('[data-line]')].reverse().forEach(el => {
    const id = map[Number(el.dataset.line) + 1];
    if (id === undefined || el.dataset.item || taken.has(id) || /^(UL|OL|TABLE|BLOCKQUOTE|PRE)$/.test(el.tagName)) { return; }
    taken.add(id);
    // A task: the list item itself (its paragraph inside it has the same line).
    let target = el;
    if (el.tagName === 'P' && el.parentElement && el.parentElement.tagName === 'LI' && el.parentElement.dataset.line === el.dataset.line) { target = el.parentElement; }
    if (target.dataset.item) { return; }
    target.dataset.item = id; target.classList.add('item');
    if (kinds[id].kind === 'task') {
      target.classList.add('task');
      const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      const t = walker.nextNode();
      if (t) { t.textContent = t.textContent.replace(/^\\s*\\[[ xX]\\]\\s*/, ''); }
      const box = document.createElement('input'); box.type = 'checkbox'; box.checked = kinds[id].done;
      box.addEventListener('click', e => { e.stopPropagation(); vscode.postMessage({ cmd: 'toggle', ids: [id] }); });
      target.insertBefore(box, target.firstChild);
      if (kinds[id].done) { target.classList.add('done-task'); }
    }
    els[id] = target;
  });
  // A story page: each line it shows comes from a line of a file (a click opens it there) and an item (selected
  // with Ctrl+click): a block of several lines, each line its own.
  const pm = pageMap[sec.dataset.file];
  if (pm) {
    sec.querySelectorAll('[data-line]').forEach(el => {
      const at = pm[Number(el.dataset.line)];
      if (!at || el.dataset.atFile || /^(UL|OL|TABLE|BLOCKQUOTE|PRE)$/.test(el.tagName)) { return; }
      // A list item's paragraph: the list item.
      let target = el;
      if (el.tagName === 'P' && el.parentElement && el.parentElement.tagName === 'LI' && el.parentElement.dataset.line === el.dataset.line) { target = el.parentElement; }
      if (target.dataset.atFile) { return; }
      target.dataset.atFile = at.f; target.dataset.atLine = at.l; target.classList.add('item'); target.title = 'Edit (Ctrl+click: select)';
      if (at.i >= 0) { target.dataset.item = at.i; if (!els[at.i]) { els[at.i] = target; } }
    });
  }
});
function show() {
  document.querySelectorAll('.item.sel').forEach(e => e.classList.remove('sel'));
  sel.forEach(i => els[i] && els[i].classList.add('sel'));
  const any = sel.length > 0;
  document.querySelector('[data-act=edit]').disabled = sel.length !== 1;
  document.querySelector('[data-act=delete]').disabled = !any;
  document.querySelector('[data-act=agent]').disabled = !any;
  document.querySelector('[data-act=toggle]').disabled = !sel.some(i => kinds[i].kind === 'task');
  document.getElementById('hint').innerHTML = any ? '<b>' + sel.length + '</b> selected &middot; Esc: none' : 'Click a task, requirement, scenario or section (Ctrl/Cmd: several)';
}
function order() { return els.map((e, i) => e ? i : -1).filter(i => i >= 0).sort((a, b) => els[a].compareDocumentPosition(els[b]) & 4 ? -1 : 1); }
// Zoom: the text of the page (not the bar), with the buttons, Ctrl+wheel and a trackpad pinch (a wheel with Ctrl).
let zoom = (vscode.getState() || {}).zoom || 1;
function setZoom(z) {
  zoom = Math.min(3, Math.max(0.5, Math.round(z * 100) / 100));
  document.documentElement.style.setProperty('--z', zoom);
  document.getElementById('pct').textContent = Math.round(zoom * 100) + '%';
  vscode.setState({ ...(vscode.getState() || {}), zoom });
}
setZoom(zoom);
// Where the page was scrolled (on this tab): put back when it is drawn again (after an edit, a refresh).
const tabNow = ${this.tab};
{ const st = vscode.getState() || {}; if (!jump && st.tab === tabNow && st.scroll) { window.scrollTo(0, st.scroll); } }
let scrollTimer = 0;
window.addEventListener('scroll', () => { clearTimeout(scrollTimer); scrollTimer = setTimeout(() => vscode.setState({ ...(vscode.getState() || {}), tab: tabNow, scroll: window.scrollY }), 150); });
document.addEventListener('wheel', e => {
  if (!e.ctrlKey) { return; }
  e.preventDefault();
  // Keep the point under the pointer where it is.
  const y = e.clientY, before = (window.scrollY + y) / zoom;
  setZoom(zoom * Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.01)));
  window.scrollTo({ top: before * zoom - y });
}, { passive: false });
// Previous / next story (Ctrl+Up, Ctrl+Down): the page's parts one after another - a story's page under its header -
// so a review goes story by story. The one in view is marked; the toolbar says which.
const steps = [...document.querySelectorAll('section.part')];
const barH = () => document.querySelector('.bar').offsetHeight;
function curStep() { let c = 0; steps.forEach((p, i) => { if (p.getBoundingClientRect().top <= barH() + 24) { c = i; } }); return c; }
function markStep() {
  const c = curStep();
  steps.forEach((p, i) => p.classList.toggle('cur', i === c && steps.length > 1));
  const stories = steps.filter(p => p.classList.contains('story'));
  const at = stories.indexOf(steps[c]);
  document.getElementById('nav').hidden = steps.length < 2;
  document.getElementById('pos').textContent = at >= 0 ? 'Story ' + (at + 1) + '/' + stories.length : steps[c] && steps[c].classList.contains('story') ? '' : 'Overview';
}
function stepTo(d) {
  const c = curStep();
  const top = p => p.getBoundingClientRect().top + window.scrollY - barH() - 6;
  // Previous, from inside a story: its own start first.
  const n = d < 0 && steps[c] && steps[c].getBoundingClientRect().top < barH() - 40 ? steps[c] : steps[c + d];
  if (!n) { return; }
  window.scrollTo({ top: Math.max(0, top(n)) });
  requestAnimationFrame(markStep);
}
let stepFrame = 0;
window.addEventListener('scroll', () => { cancelAnimationFrame(stepFrame); stepFrame = requestAnimationFrame(markStep); });
document.addEventListener('click', e => {
  const sb = e.target.closest('[data-step]');
  if (sb) { stepTo(Number(sb.dataset.step)); return; }
  const zb = e.target.closest('[data-zoom]');
  if (zb) { const k = zb.dataset.zoom; setZoom(k === 'reset' ? 1 : zoom * (k === 'in' ? 1.1 : 1 / 1.1)); return; }
  const tab = e.target.closest('[data-tab]');
  if (tab) { vscode.postMessage({ cmd: 'tab', tab: Number(tab.dataset.tab) }); return; }
  const act = e.target.closest('[data-act]');
  if (act) { vscode.postMessage({ cmd: act.dataset.act, ids: sel }); return; }
  const wr = e.target.closest('[data-write]');
  if (wr) { e.preventDefault(); vscode.postMessage({ cmd: 'write', href: wr.dataset.write }); return; }
  const src = e.target.closest('[data-src]');
  if (src) { e.preventDefault(); vscode.postMessage({ cmd: 'source', file: src.dataset.src }); return; }
  const a = e.target.closest('a[href]');
  if (a) { e.preventDefault(); const sec = a.closest('section.part'); vscode.postMessage({ cmd: 'link', href: a.getAttribute('href'), file: sec ? sec.dataset.file : '' }); return; }
  // A story page and its heading: a click opens the file at the line it comes from.
  const sh = e.target.closest('section.story [data-at-file], .edit-head');
  if (sh && !e.ctrlKey && !e.metaKey) { vscode.postMessage({ cmd: 'editAt', file: sh.dataset.atFile, line: Number(sh.dataset.atLine) }); return; }
  const it = e.target.closest('.item[data-item]');
  if (!it) { return; }
  const id = Number(it.dataset.item);
  if (e.ctrlKey || e.metaKey) { sel = sel.includes(id) ? sel.filter(x => x !== id) : sel.concat(id); }
  else { sel = [id]; }
  show();
});
document.addEventListener('dblclick', e => { if (e.target.closest('section.story')) { return; } const it = e.target.closest('.item[data-item]'); if (it) { vscode.postMessage({ cmd: 'edit', ids: [Number(it.dataset.item)] }); } });
document.addEventListener('keydown', e => {
  // Ctrl+F (Cmd+F): LazySpec's find, not the page's.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); vscode.postMessage({ cmd: 'find' }); return; }
  // Ctrl+Down / Ctrl+Up (Cmd on a Mac): the next / previous story.
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) { e.preventDefault(); stepTo(e.key === 'ArrowDown' ? 1 : -1); return; }
  if (e.key === 'Escape') { sel = []; show(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const o = order(); if (!o.length) { return; }
    const cur = sel.length ? o.indexOf(sel[sel.length - 1]) : -1;
    const next = o[Math.max(0, Math.min(o.length - 1, cur + (e.key === 'ArrowDown' ? 1 : -1)))];
    sel = [next]; show(); els[next].scrollIntoView({ block: 'nearest' }); e.preventDefault(); return;
  }
  if (!sel.length) { return; }
  if (e.key === 'Enter') { vscode.postMessage({ cmd: 'edit', ids: sel }); }
  else if (e.key === 'Delete') { vscode.postMessage({ cmd: 'delete', ids: sel }); }
  else if (e.key === ' ') { e.preventDefault(); vscode.postMessage({ cmd: 'toggle', ids: sel }); }
  else if (e.key === 'a') { vscode.postMessage({ cmd: 'agent', ids: sel }); }
});
// The file headers stick under the bar.
document.documentElement.style.setProperty('--bar', document.querySelector('.bar').offsetHeight + 'px');
${slug.toString()}
/** A part, at a heading of it: by its id, or by the anchor its text makes. */
function go(file, anchor) {
  const sec = [...document.querySelectorAll('section.part')].find(s => s.dataset.file === file);
  if (!sec) { return; }
  const flat = s => s.replace(/-+/g, '-');
  const find = root => [...root.querySelectorAll('h1, h2, h3, h4, h5, h6')].find(x => x.id === anchor || flat(slug(x.textContent)) === flat(anchor));
  // In its part first, then anywhere on the page (a story list linking the stories under it).
  const head = root => [...root.querySelectorAll('section.part')].find(p => { const n = p.querySelector('.part-head .name'); return n && flat(slug(n.textContent)) === flat(anchor); });
  const h = anchor ? find(sec) || find(document) || head(document) : null;
  const el = h || sec;
  window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - document.querySelector('.bar').offsetHeight - (h ? 40 : 0) });
}
window.addEventListener('message', e => { if (e.data && e.data.cmd === 'goto') { go(e.data.file, e.data.anchor); } });
if (jump && jump.anchor !== undefined) { go(jump.file, jump.anchor); }
else if (jump) {
  const sec = [...document.querySelectorAll('section.part')].find(s => s.dataset.file === jump.file);
  const id = sec && (items[jump.file] || {})[jump.line];
  if (id !== undefined && els[id]) { sel = [id]; els[id].scrollIntoView({ block: 'center' }); }
}
show();
markStep();
</script></body></html>`;
  }
}
