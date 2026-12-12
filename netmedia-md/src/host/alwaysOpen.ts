// "Always open Markdown in netmedia.md": other extensions open .md files as plain text (showTextDocument), which skips
// workbench.editorAssociations. When mdEditor.openByDefault is on, a tab that is newly OPENED as text is reopened in the Word
// view in its own group, at the line the text editor was on. Tabs already open at activation are never judged (restored
// source tabs stay). Skips (see shared/alwaysOpen.ts): diffs, non-file schemes, large files, dirty tabs, and files opened as
// source on purpose (Show Source / toggleView, marked in explicitText.ts for as long as a text tab of the file is open).
// Limit: a tab the user opened as text with "Reopen Editor With…" cannot be told apart from an extension's, and is reopened
// once; use Show Source for a text view. Opening never writes: this only changes which editor shows the file.
import * as vscode from 'vscode';
import { shouldReopenInWord } from '../shared/alwaysOpen';
import { isExplicitText, textTabClosed } from './explicitText';
import { showWordAtLine } from './provider';

async function sizeOf(uri: vscode.Uri): Promise<number | undefined> {
  try { return (await vscode.workspace.fs.stat(uri)).size; } catch { return undefined; }
}

/** The tab is still open in its group, still a text tab of `key`, and clean. */
const stillValid = (tab: vscode.Tab, key: string) =>
  tab.group.tabs.includes(tab) && tab.input instanceof vscode.TabInputText && tab.input.uri.toString() === key && !tab.isDirty;

async function consider(tab: vscode.Tab) {
  const input = tab.input;
  if (!(input instanceof vscode.TabInputText)) return;
  const key = input.uri.toString();
  const facts = {
    enabled: vscode.workspace.getConfiguration('mdEditor').get<boolean>('openByDefault', false),
    isPlainText: true, scheme: input.uri.scheme, path: input.uri.path, isDirty: tab.isDirty,
    explicitText: isExplicitText(input.uri),
  };
  if (!shouldReopenInWord({ ...facts, size: undefined }) || !vscode.workspace.isTrusted) return;
  const size = await sizeOf(input.uri);
  if (size === undefined) return; // cannot confirm the size: fail closed
  if (!stillValid(tab, key) || isExplicitText(input.uri) || !shouldReopenInWord({ ...facts, isDirty: false, size })) return;
  const editor = vscode.window.visibleTextEditors.find((e) => e.document.uri.toString() === key);
  const line = editor?.selection.active.line;
  const group = tab.group;
  const active = tab.isActive;
  await showWordAtLine(input.uri, group.viewColumn, line, { sameGroup: true, preserveFocus: !active, preview: tab.isPreview });
  if (!stillValid(tab, key)) return; // edited or closed while the Word view opened: keep the source tab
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
  return vscode.window.tabGroups.onDidChangeTabs((e) => {
    closedText(e.closed);
    for (const tab of e.opened) void consider(tab).catch((err) => console.warn('netmedia.md could not reopen a Markdown tab', err));
  });
}
