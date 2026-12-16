// "Always open Markdown in netmedia.md": other extensions open .md files as plain text (showTextDocument), which skips
// workbench.editorAssociations. When mdEditor.openByDefault is on, a tab that is newly OPENED as text is reopened in the Word
// view in its own group, at the line the text editor was on. Tabs already open at activation are never judged (restored
// source tabs stay). Skips (see shared/alwaysOpen.ts): diffs, non-file schemes, large files, dirty tabs, and files opened as
// source on purpose. Reopen Editor With… is inferred from a pinned text tab replacing the same file's visual
// tab in its group. Explicit text tabs stay text until the last one closes. Effective editor associations also take priority.
import * as vscode from 'vscode';
import { VIEW_TYPE } from '../protocol';
import { isMarkdownPath, isTextReplacement, markdownAssociation, REPLACEMENT_MS, shouldReopenInWord } from '../shared/alwaysOpen';
import { isExplicitText, markExplicitText, textTabClosed } from './explicitText';
import { showWordAtLine } from './provider';

async function sizeOf(uri: vscode.Uri): Promise<number | undefined> {
  try { return (await vscode.workspace.fs.stat(uri)).size; } catch { return undefined; }
}

/** The tab is still open in its group, still a text tab of `key`, and clean. */
const stillValid = (tab: vscode.Tab, key: string) =>
  tab.group.tabs.includes(tab) && tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === key && !tab.isDirty;

const SETTLE_MS = 120;
const SAVE_MS = 3000;

/** The line a link asked for. Callers such as Claude Code select it only after the text editor has opened, and before that VS
 *  Code restores (and reports) the line remembered from last time. So let the selection settle, then read it. No selection at
 *  all: the file was opened without a line, and the Word view keeps its own position. */
function requestedLine(key: string, group: vscode.TabGroup): Promise<number | undefined> {
  return new Promise((resolve) => {
    const earliest = Date.now() + REPLACEMENT_MS;
    const matches = (ed: vscode.TextEditor) => ed.viewColumn === group.viewColumn && ed.document.uri.toString() === key;
    const finish = () => {
      changed.dispose();
      const at = vscode.window.visibleTextEditors.find(matches)?.selection;
      resolve(at && (at.start.line > 0 || !at.isEmpty) ? at.start.line : undefined);
    };
    let timer = setTimeout(finish, REPLACEMENT_MS);
    const changed = vscode.window.onDidChangeTextEditorSelection(({ textEditor }) => {
      if (!matches(textEditor)) return;
      clearTimeout(timer);
      timer = setTimeout(finish, Math.max(SETTLE_MS, earliest - Date.now()));
    });
  });
}

/** A link clicked right after an edit meets a file auto save has not written yet. Wait for that save, not for new typing. */
async function savedSoon(tab: vscode.Tab, key: string): Promise<boolean> {
  if (!tab.isDirty) return true;
  const document = vscode.workspace.textDocuments.find((d) => d.uri.toString() === key);
  if (!document || vscode.workspace.getConfiguration('files', document.uri).get('autoSave') === 'off') return false;
  const { version } = document;
  const until = Date.now() + SAVE_MS;
  while (document.isDirty && document.version === version && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  return !document.isDirty && document.version === version;
}

async function consider(tab: vscode.Tab) {
  const input = tab.input;
  if (!(input instanceof vscode.TabInputText)) return;
  const key = input.uri.toString();
  if (!isMarkdownPath(input.uri.path) || isExplicitText(input.uri) || !await savedSoon(tab, key)) return;
  const facts = (size?: number) => ({
    enabled: vscode.workspace.getConfiguration('mdEditor', input.uri).get<boolean>('openByDefault', false),
    isPlainText: true, scheme: input.uri.scheme, path: input.uri.path, isDirty: tab.isDirty,
    explicitText: isExplicitText(input.uri),
    association: markdownAssociation(input.uri.path, vscode.workspace.getConfiguration('workbench', input.uri)
      .get<Record<string, string>>('editorAssociations')),
    size,
  });
  if (!shouldReopenInWord(facts()) || !vscode.workspace.isTrusted) return;
  const size = await sizeOf(input.uri);
  if (size === undefined) return; // cannot confirm the size: fail closed
  if (!stillValid(tab, key) || !shouldReopenInWord(facts(size))) return;
  const line = await requestedLine(key, tab.group);
  if (!stillValid(tab, key) || !shouldReopenInWord(facts(size))) return;
  const group = tab.group;
  const active = tab.isActive;
  await showWordAtLine(input.uri, group.viewColumn, line, { sameGroup: true, preserveFocus: !active, preview: tab.isPreview, exact: true });
  if (!stillValid(tab, key) || isExplicitText(input.uri)) return;
  try { await vscode.window.tabGroups.close(tab); } catch { /* already closed */ }
}

function closedText(tabs: readonly vscode.Tab[]) {
  const open = new Map<string, number>();
  for (const g of vscode.window.tabGroups.all) for (const t of g.tabs) {
    if (t.input instanceof vscode.TabInputText) open.set(t.input.uri.toString(), (open.get(t.input.uri.toString()) ?? 0) + 1);
  }
  for (const t of tabs) if (t.input instanceof vscode.TabInputText) textTabClosed(t.input.uri, open.get(t.input.uri.toString()) ?? 0);
}

export function registerAlwaysOpen(): vscode.Disposable {
  const wordUri = (tab: vscode.Tab) =>
    tab.input instanceof vscode.TabInputCustom && tab.input.viewType === VIEW_TYPE ? tab.input.uri.toString() : undefined;
  const openedText = new Map<vscode.Tab, number>();
  const closedWord = new Map<vscode.Tab, number>();
  return vscode.window.tabGroups.onDidChangeTabs((e) => {
    closedText(e.closed);
    const now = Date.now();
    for (const recent of [openedText, closedWord]) {
      for (const [tab, time] of recent) if (now - time > REPLACEMENT_MS) recent.delete(tab);
    }
    for (const tab of e.closed) {
      openedText.delete(tab);
      if (wordUri(tab) !== undefined) closedWord.set(tab, now);
    }
    for (const tab of e.opened) {
      if (tab.input instanceof vscode.TabInputText && !tab.isPreview && isMarkdownPath(tab.input.uri.path)) openedText.set(tab, now);
    }
    for (const [tab, openedAt] of openedText) {
      if (!(tab.input instanceof vscode.TabInputText) || !tab.group.tabs.includes(tab)) continue;
      const key = tab.input.uri.toString();
      const wordRemains = tab.group.tabs.some(other => wordUri(other) === key);
      for (const [word, closedAt] of closedWord) {
        if (!isTextReplacement(openedAt, closedAt, tab.isPreview, tab.group === word.group, key === wordUri(word), wordRemains)) continue;
        markExplicitText(tab.input.uri);
        openedText.delete(tab);
        closedWord.delete(word);
        break;
      }
    }
    for (const tab of e.opened) void consider(tab).catch((err) => console.warn('netmedia.md could not reopen a Markdown tab', err));
  });
}
