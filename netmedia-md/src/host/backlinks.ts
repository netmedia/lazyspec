// Backlinks: other workspace markdown files that link to this document (from the shared reference index).
// Read-only.
import * as vscode from 'vscode';
import { posix } from 'node:path';
import type { Backlink } from '../protocol';
import { linkLine } from '../shared/backlinkSnippet';
import { key, markdownFiles, referenceIndex, scanRoots } from './workspace';

const MAX = 50;

async function read(u: vscode.Uri): Promise<string> {
  const open = vscode.workspace.textDocuments.find((d) => key(d.uri) === key(u));
  if (open) return open.getText();
  try { return Buffer.from(await vscode.workspace.fs.readFile(u)).toString('utf8'); } catch { return ''; }
}

export async function backlinks(document: vscode.TextDocument): Promise<Backlink[]> {
  const docDir = vscode.Uri.joinPath(document.uri, '..');
  const files = (await markdownFiles(scanRoots(docDir))).filter((f) => key(f) !== key(document.uri));
  const hits = (await referenceIndex(files)).filter((e) => e.refs.refersNonImage(document.uri.path));
  const multi = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  const out = await Promise.all(hits.map(async ({ uri }): Promise<Backlink> => {
    const text = await read(uri);
    const h = /^#[ \t]+(.+?)[ \t#]*$/m.exec(text);
    return {
      title: h?.[1].trim() || posix.basename(uri.path).replace(/\.(md|markdown)$/i, ''),
      detail: vscode.workspace.asRelativePath(uri, multi),
      href: posix.relative(docDir.path, uri.path).split('/').map((s) => (s === '..' ? s : encodeURIComponent(s))).join('/'),
      snippet: linkLine(text, posix.dirname(uri.path), document.uri.path),
    };
  }));
  return out.sort((a, b) => a.detail.localeCompare(b.detail)).slice(0, MAX);
}
