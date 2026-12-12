// Diagram tabs: one Mermaid block of a markdown file opened in its own editor tab (Super Edit), so it can be maximized,
// split or moved to another window. The tab runs the same webview (html mode "diagram") on a one-block document; every
// edit it sends is written into that block's body range of the real TextDocument, which stays the single source of truth
// (Word views and the text editor update through onDidChangeTextDocument as for any edit). Changes made elsewhere reach
// the tab as `update`; the block is found again by index and body (shared/mermaidBlocks.ts relocate). Echo guard as in
// provider.ts: `applying` while our own edit lands, `version` for stale edits.
import * as vscode from 'vscode';
import type { HostMessage, WebviewMessage } from '../protocol';
import { bodyEdit, mermaidBlocks, relocate, tabMarkdown } from '../shared/mermaidBlocks';
import { markExplicitText } from './explicitText';
import { html } from './html';
import { rememberDraft } from './drafts';
import { remoteImagesAllowed } from './trust';
import { webviewMessage } from './webviewMessage';
import { readViewSettings } from './settings';

interface Tab {
  uri: vscode.Uri;
  panel: vscode.WebviewPanel;
  index: number;
  /** Last body the tab and the document agree on. */
  body: string;
  /** How many mermaid blocks the document had then (tells "edited elsewhere" from "deleted"). */
  count: number;
  /** Version of the last `update` sent; edits based on an older one are stale. */
  version: number;
  applying: boolean;
  writes: Promise<void>;
  /** Everything posted to this tab (test API). */
  posted: HostMessage[];
}

const tabs = new Set<Tab>();
let extensionUri: vscode.Uri | undefined;
let capture = false;
const same = (a: vscode.Uri, b: vscode.Uri) => a.toString() === b.toString();
const name = (uri: vscode.Uri) => uri.path.split('/').pop() || 'Document';

export function initDiagramTabs(context: vscode.ExtensionContext) { extensionUri = context.extensionUri; capture = context.extensionMode === vscode.ExtensionMode.Test; }

const post = (t: Tab, m: HostMessage) => {
  if (!tabs.has(t)) return;
  if (capture) t.posted.push(m);
  t.panel.webview.postMessage(m).then(undefined, () => {});
};
const update = (t: Tab) => post(t, { type: 'update', markdown: tabMarkdown(t.body), version: ++t.version });

/** Open (or reveal) the tab for the `index`-th mermaid block of `document`, whose body the Word view saw as `text`. */
export function openDiagramTab(document: vscode.TextDocument, index: number, text: string) {
  if (!extensionUri) return;
  const block = relocate(mermaidBlocks(document.getText()), index, text.replace(/\r\n/g, '\n'));
  if (!block) { void vscode.window.showWarningMessage('netmedia.md could not find that diagram in the file.'); return; }
  const open = [...tabs].find((t) => same(t.uri, document.uri) && t.index === block.index);
  if (open) { open.panel.reveal(); return; }
  const docDir = vscode.Uri.joinPath(document.uri, '..');
  const panel = vscode.window.createWebviewPanel('mdEditor.diagram', `${name(document.uri)} · Diagram ${block.index + 1}`,
    vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [vscode.Uri.joinPath(extensionUri, 'dist'), docDir, ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri)],
    });
  const tab: Tab = { uri: document.uri, panel, index: block.index, body: block.body, count: mermaidBlocks(document.getText()).length, version: 0, applying: false, writes: Promise.resolve(), posted: [] };
  tabs.add(tab);
  panel.onDidDispose(() => tabs.delete(tab));
  panel.webview.onDidReceiveMessage((m: unknown) => { if (webviewMessage(m)) void receive(tab, m).catch(() => {}); });
  panel.webview.html = html(panel.webview, extensionUri, 'diagram', remoteImagesAllowed(document.uri));
}

/** Document changes made outside a tab (Word view, text editor, git, another tab) → that tab's `update`. */
export function onDocumentChangeForTabs(e: vscode.TextDocumentChangeEvent) {
  for (const t of tabs) {
    if (!same(e.document.uri, t.uri) || t.applying || !e.contentChanges.length) continue;
    const blocks = mermaidBlocks(e.document.getText());
    const block = relocate(blocks, t.index, t.body, t.count);
    if (!block) {
      void vscode.window.showInformationMessage(`The diagram was removed from ${name(t.uri)}, so its tab closed.`);
      t.panel.dispose();
      continue;
    }
    t.count = blocks.length;
    t.index = block.index;
    if (block.body !== t.body) { t.body = block.body; update(t); }
  }
}

export function broadcastTabSettings() {
  const settings = readViewSettings();
  for (const t of tabs) post(t, { type: 'settings', settings });
}

function receive(t: Tab, m: WebviewMessage): Promise<void> {
  const job = t.writes.then(() => handle(t, m));
  t.writes = job.catch(() => {});
  return job;
}

async function handle(t: Tab, m: WebviewMessage) {
  const document = await vscode.workspace.openTextDocument(t.uri);
  switch (m.type) {
    case 'ready': {
      let base = t.panel.webview.asWebviewUri(vscode.Uri.joinPath(t.uri, '..')).toString();
      if (!base.endsWith('/')) base += '/';
      post(t, { type: 'settings', settings: readViewSettings() });
      post(t, { type: 'resources', baseUri: base });
      update(t);
      return;
    }
    case 'recoverDraft':
      await rememberDraft(t.uri, m.markdown);
      if (m.requestId !== undefined) post(t, { type: 'draftStored', requestId: m.requestId });
      return;
    case 'edit': {
      const accepted = () => { if (m.revision !== undefined) post(t, { type: 'editAccepted', revision: m.revision }); };
      if (!tabs.has(t) || m.baseVersion !== t.version) { await rememberDraft(t.uri, m.markdown); return update(t); }
      const next = mermaidBlocks(m.markdown)[0];
      if (!next) return update(t);
      const blocks = mermaidBlocks(document.getText());
      const block = relocate(blocks, t.index, t.body, t.count);
      if (!block) { await rememberDraft(t.uri, m.markdown); return; }
      t.count = blocks.length;
      if (next.body === block.body) { t.body = next.body; return accepted(); }
      const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
      const e = bodyEdit(block, next.body, eol);
      const edit = new vscode.WorkspaceEdit();
      edit.replace(t.uri, new vscode.Range(document.positionAt(e.start), document.positionAt(e.end)), e.text);
      t.applying = true;
      let ok = false;
      try { ok = await vscode.workspace.applyEdit(edit); } catch { /* reported below */ } finally { t.applying = false; }
      if (ok) { t.body = next.body; t.index = block.index; accepted(); }
      else { await rememberDraft(t.uri, m.markdown); update(t); }
      return;
    }
    case 'saveDocument':
      if (document.isDirty && !await document.save()) void vscode.window.showWarningMessage('netmedia.md could not save the file.');
      return;
    case 'closeDiagramTab':
      t.panel.dispose();
      return;
    case 'showSource': {
      const block = relocate(mermaidBlocks(document.getText()), t.index, t.body);
      markExplicitText(document.uri);
      const editor = await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
      if (block) editor.revealRange(new vscode.Range(document.positionAt(block.bodyStart), document.positionAt(block.bodyStart)), vscode.TextEditorRevealType.AtTop);
      return;
    }
    default:
      return; // links, images, proofreading … are Word view features; the tab only edits its diagram
  }
}

/** Test API: the open diagram tabs, what each was sent, and a way to play a tab webview's message. */
export const diagramTabs = () => [...tabs].map((t) => ({ uri: t.uri.toString(), index: t.index, body: t.body, title: t.panel.title, version: t.version, posted: t.posted }));
export const simulateTabMessage = (i: number, m: WebviewMessage) => { const t = [...tabs][i]; if (!t) throw new Error('no diagram tab ' + i); return receive(t, m); };
