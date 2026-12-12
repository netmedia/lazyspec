// Resolves local document links and opens each file in its editor or OS handler.
import * as vscode from 'vscode';
import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { posix } from 'node:path';
import { isExecutablePath, type LocalDestination } from '../shared/linkDestination';
import { anchorSlug, slugs } from '../shared/slug';
import { scopedTarget } from './trust';

const markdown = /\.(md|markdown)$/i;
const systemFile = /\.(?:png|jpe?g|gif|svg|heic|heif|webp|avif|bmp|tiff?|ico|pdf|xlsx?|xlsm|csv|docx?|pptx?|key|pages|numbers|zip)$/i;
const knownText = /\.(?:md|markdown|mdx|mdown|mkd|txt|text|log|ini|cfg|conf|[cm]?js)$/i;

export function resolveLinkFile({ path }: LocalDestination, dir?: vscode.Uri): vscode.Uri | undefined {
  if (path === '~' || path.startsWith('~/')) return vscode.Uri.joinPath(vscode.Uri.file(homedir()), path.slice(2));
  if (path.startsWith('/')) return vscode.Uri.joinPath(vscode.Uri.file(path));
  return dir && vscode.Uri.joinPath(dir, path);
}

function isTextFile(uri: vscode.Uri): boolean {
  const name = posix.basename(uri.path).toLowerCase();
  if (systemFile.test(name)) return false;
  if (knownText.test(name) || /^(?:readme|license|copying|changelog|authors|notice)$/.test(name)) return true;
  if (vscode.workspace.textDocuments.some(doc => doc.uri.toString() === uri.toString() && doc.languageId !== 'plaintext')) return true;
  const matches = (patterns: string[]) => patterns.some(pattern =>
    posix.matchesGlob(pattern.includes('/') ? uri.path.toLowerCase() : name, pattern.toLowerCase()));
  const associations = vscode.workspace.getConfiguration('files', uri).get<Record<string, string>>('associations', {});
  if (matches(Object.keys(associations))) return true;
  return vscode.extensions.all.some(extension => {
    const languages: { extensions?: string[]; filenames?: string[]; filenamePatterns?: string[] }[] =
      extension.packageJSON.contributes?.languages ?? [];
    return languages.some(language => language.extensions?.some(ext => name.endsWith(ext.toLowerCase()))
      || language.filenames?.some(file => name === file.toLowerCase())
      || (language.filenamePatterns && matches(language.filenamePatterns)));
  });
}

async function anchorRange(doc: vscode.TextDocument, fragment: string): Promise<vscode.Range | undefined> {
  if (doc.languageId === 'markdown') {
    const symbols = await vscode.commands.executeCommand<vscode.DocumentSymbol[]>('vscode.executeDocumentSymbolProvider', doc.uri);
    const headings: vscode.DocumentSymbol[] = [];
    const visit = (symbol: vscode.DocumentSymbol) => {
      if (/^#{1,6} /.test(symbol.name)) headings.push(symbol);
      symbol.children?.forEach(visit);
    };
    symbols?.forEach(visit);
    const index = slugs(headings.map(symbol => symbol.name.replace(/^#{1,6} /, ''))).indexOf(anchorSlug('#' + fragment));
    if (index >= 0) {
      const start = headings[index].selectionRange.start;
      return new vscode.Range(start, start);
    }
  }
  const line = /^L(\d+)$/i.exec(fragment)?.[1];
  if (line && Number(line) > 0 && Number(line) <= doc.lineCount) return doc.lineAt(Number(line) - 1).range;
}

export async function openLinkFile(destination: LocalDestination, source?: vscode.Uri, dir?: vscode.Uri): Promise<void> {
  const target = resolveLinkFile(destination, dir);
  if (!target) return;
  const name = target.scheme === 'file' ? target.fsPath : target.toString(true);
  const error = (message: string) => { void vscode.window.showErrorMessage(vscode.l10n.t(message, name)); };
  if (!vscode.workspace.isTrusted && !await scopedTarget(target, dir)) {
    error('Cannot open this file or folder in Restricted Mode: {0}');
    return;
  }
  const beside = vscode.workspace.getConfiguration('markdown', source ?? target).get('links.openLocation') === 'beside';
  const options = { viewColumn: beside ? vscode.ViewColumn.Beside : vscode.ViewColumn.Active, preserveFocus: false };
  try {
    if (target.scheme !== 'file') {
      const info = await vscode.workspace.fs.stat(target);
      if (info.type & vscode.FileType.File && !isExecutablePath(target.path)) await vscode.commands.executeCommand('vscode.open', target, options);
      return;
    }

    // Follow symlinks before deciding whether a target can be passed to the OS.
    const actual = vscode.Uri.file(await realpath(target.fsPath));
    const info = await stat(actual.fsPath);
    const executable = process.platform !== 'win32' && info.isFile() && (info.mode & 0o111) !== 0;
    if (isExecutablePath(target.path) || isExecutablePath(actual.path) || executable) {
      await vscode.commands.executeCommand('revealFileInOS', target);
      void vscode.window.showInformationMessage(vscode.l10n.t('Revealed an executable or installer without opening it: {0}', name));
      return;
    }
    if (actual.authority || (!info.isFile() && !info.isDirectory())) {
      error('Cannot open this file or folder: {0}');
      return;
    }
    if (info.isDirectory() || !isTextFile(actual)) {
      if (!await vscode.env.openExternal(actual)) error('No system handler could open: {0}');
      return;
    }
    if (markdown.test(target.path) && !destination.fragment) {
      // Respect the chosen Markdown editor, including custom editors.
      await vscode.commands.executeCommand('vscode.open', target, options);
      return;
    }
    const document = await vscode.workspace.openTextDocument(target);
    const selection = destination.fragment ? await anchorRange(document, destination.fragment) : undefined;
    await vscode.window.showTextDocument(document, { ...options, selection });
  } catch (failure) {
    const code = (failure as NodeJS.ErrnoException).code;
    error(code === 'ENOENT' || code === 'ENOTDIR' || code === 'FileNotFound'
      ? 'Linked file or folder not found: {0}' : 'Cannot open this file or folder: {0}');
  }
}
