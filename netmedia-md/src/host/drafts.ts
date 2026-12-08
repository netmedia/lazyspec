// Unapplied drafts are stored per workspace and recovered as a separate untitled document.
import * as vscode from 'vscode';
import { MAX_EDIT_BYTES } from './webviewMessage';

const KEY = 'mdEditor.unappliedDrafts';
type Draft = { uri: string; markdown: string; time: number };
let storage: vscode.Memento;
let queue = Promise.resolve();

export function setupDrafts(state: vscode.Memento) { storage = state; }

function entries() { return storage.get<Draft[]>(KEY, []); }

function change(update: (drafts: Draft[]) => Draft[]) {
  const write = queue.then(() => storage.update(KEY, update(entries())));
  queue = write.catch(() => {});
  return write;
}

export async function rememberDraft(uri: vscode.Uri, markdown: string) {
  if (Buffer.byteLength(markdown) > MAX_EDIT_BYTES) return;
  const name = uri.toString();
  let added = false;
  try {
    await change(all => {
      if (all.some(d => d.uri === name && d.markdown === markdown)) return all;
      added = true;
      return [{ uri: name, markdown, time: Date.now() }, ...all].slice(0, 8);
    });
  } catch {
    // Preserve the text in the workbench if the local store itself is unavailable.
    const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: markdown });
    await vscode.window.showTextDocument(doc);
    return;
  }
  if (added) void vscode.window.showWarningMessage(
    'netmedia.md saved an unapplied draft. Recover it as a separate document.', 'Open Draft',
  ).then(action => { if (action) return openRecoveredDraft(name); });
}

export async function openRecoveredDraft(uri?: string) {
  await queue;
  const all = entries().filter(d => !uri || d.uri === uri);
  if (!all.length) {
    if (!uri) void vscode.window.showInformationMessage('There are no unapplied netmedia.md drafts.');
    return;
  }
  const entry = all.length === 1 ? all[0] : (await vscode.window.showQuickPick(all.map(d => ({
    label: vscode.workspace.asRelativePath(vscode.Uri.parse(d.uri)),
    description: new Date(d.time).toLocaleString(), draft: d,
  })), { placeHolder: 'Choose a Markdown draft to recover' }))?.draft;
  if (!entry) return;
  const doc = await vscode.workspace.openTextDocument({ language: 'markdown', content: entry.markdown });
  await vscode.window.showTextDocument(doc);
  await change(drafts => drafts.filter(d => !(d.uri === entry.uri && d.markdown === entry.markdown)));
}
