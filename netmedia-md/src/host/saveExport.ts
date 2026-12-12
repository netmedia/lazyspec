// Save an export to a user-selected file; hand Google Workspace imports to the signed-in browser.
import * as vscode from 'vscode';
import { stat } from 'node:fs/promises';
import { posix } from 'node:path';
import { confirmExport, exportImages } from './exportAssets';
import type { ExportWarnings, OfficeExport } from '../protocol';

const drive = vscode.Uri.parse('https://drive.google.com/');

async function sameFile(a: vscode.Uri, b: vscode.Uri): Promise<boolean> {
  if (a.toString().toLowerCase() === b.toString().toLowerCase()) return true;
  if (a.scheme !== 'file' || b.scheme !== 'file') return false;
  const [left, right] = await Promise.all([stat(a.fsPath).catch(() => undefined), stat(b.fsPath).catch(() => undefined)]);
  return !!left && !!right && left.dev === right.dev && left.ino === right.ino;
}

export async function savePageExport(document: vscode.TextDocument, kind: OfficeExport, nodes?: unknown, warnings: ExportWarnings = {}) {
  const fromMarkdown = kind === 'googleMarkdown';
  const ext = fromMarkdown ? 'md' : 'docx';
  const prefix = posix.basename(document.uri.path).replace(/\.(md|markdown)$/i, '') || 'Document';
  const filename = `${prefix}${fromMarkdown ? '-google' : ''}.${ext}`;
  const base = document.uri.scheme === 'untitled'
    ? vscode.workspace.workspaceFolders?.[0]?.uri : vscode.Uri.joinPath(document.uri, '..');
  const label = kind === 'docx' ? 'Export to Word' : kind === 'googleDocs' ? 'Prepare a formatted copy for Google Docs' : 'Prepare a Markdown copy for Google Workspace';
  // Freeze the file contents at export time. Subsequent typing must not change this snapshot.
  const markdown = fromMarkdown ? document.getText() : '';
  try {
    const target = await vscode.window.showSaveDialog({
      title: label,
      defaultUri: base && vscode.Uri.joinPath(base, filename),
      filters: { [fromMarkdown ? 'Markdown' : 'Word document']: [ext] },
    });
    if (!target) return;
    const destination = target.path.toLowerCase().endsWith('.' + ext) ? target : target.with({ path: target.path + '.' + ext });
    if (await sameFile(destination, document.uri)) {
      void vscode.window.showWarningMessage('Choose a different filename to keep the original Markdown file intact.');
      return;
    }
    if (target.path !== destination.path && await vscode.workspace.fs.stat(destination).then(() => true, () => false)) {
      const replace = await vscode.window.showWarningMessage('Replace the existing export file?', { modal: true }, 'Replace');
      if (!replace) return;
    }
    const report = { ...warnings };
    const read = exportImages(document);
    const bytes = fromMarkdown ? Buffer.from(markdown, 'utf8') : await vscode.window.withProgress({
      location: vscode.ProgressLocation.Notification, title: 'Preparing Word document…',
    }, async () => {
      const { makeWord } = await import('./wordExport');
      return makeWord(nodes, prefix, async (src, limit) => (await read(src, limit))?.data, report);
    });
    if (!fromMarkdown && !await confirmExport(report)) return;
    await vscode.workspace.fs.writeFile(destination, bytes);
    if (kind === 'docx') {
      void vscode.window.showInformationMessage('Word document exported.', 'Reveal File').then(action => {
        if (action && destination.scheme === 'file') void vscode.commands.executeCommand('revealFileInOS', destination);
      });
      return;
    }
    if (await vscode.env.openExternal(drive)) {
      void vscode.window.showInformationMessage(fromMarkdown
        ? 'Upload the saved Markdown copy in Google Drive and double-click it to edit in Markdown mode.'
        : 'Upload the saved Word copy in Google Drive. Open it with Google Docs and choose File → Save as Google Docs to convert it.');
    } else {
      void vscode.window.showWarningMessage('The copy was saved. Open drive.google.com in your browser to upload it.');
    }
  } catch (error) {
    void vscode.window.showErrorMessage(`Could not export the page: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}
