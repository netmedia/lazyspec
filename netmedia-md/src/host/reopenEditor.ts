// Reuses the workbench's tab replacement so the TextDocument stays open during the switch.
import * as vscode from 'vscode';
import { clearExplicitTextIfClosed, markExplicitText } from './explicitText';

export async function reopenActiveEditor(viewType: string, document?: vscode.TextDocument): Promise<boolean> {
  // This is the workbench's Reopen Editor With action with the picker choice supplied.
  // Older workbenches can prompt to save a dirty text-backed editor during replacement.
  const [major, minor] = vscode.version.split('.').map(Number);
  if (document?.isDirty && document.uri.scheme !== 'untitled' && major === 1 && minor < 125) {
    void vscode.window.showInformationMessage('Switching with unsaved edits requires VS Code 1.125 or later.');
    return false;
  }
  await vscode.commands.executeCommand('reopenActiveEditorWith', viewType);
  return true;
}

export function revealSourceLine(editor: vscode.TextEditor, line: number) {
  const row = Math.max(0, Math.min(Math.floor(line) || 0, editor.document.lineCount - 1));
  editor.revealRange(new vscode.Range(row, 0, row, 0), vscode.TextEditorRevealType.AtTop);
}

export async function openSourceEditor(document: vscode.TextDocument, line?: number) {
  markExplicitText(document.uri);
  const editor = await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
  if (typeof line === 'number') revealSourceLine(editor, line);
}

export async function replaceWithText(document: vscode.TextDocument, panel: vscode.WebviewPanel, line: number, flushed: boolean, cancel: () => void) {
  try {
    if (!panel.active) return;
    if (!flushed) {
      void vscode.window.showWarningMessage('netmedia.md could not apply the pending edit. Visual Markdown is still open.');
      return;
    }
    const column = panel.viewColumn;
    markExplicitText(document.uri);
    if (!await reopenActiveEditor('default', document)) return;
    const editor = vscode.window.activeTextEditor;
    if (editor?.document !== document || editor.viewColumn !== column) return;
    const row = Math.min(line, document.lineCount - 1);
    editor.selection = new vscode.Selection(row, 0, row, 0);
    revealSourceLine(editor, row);
  } finally {
    clearExplicitTextIfClosed(document.uri);
    cancel(); // provider ignores the reply if the visual tab was disposed
  }
}
