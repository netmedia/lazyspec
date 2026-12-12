// `/template`: markdown files in `.templates/` folders (the document's folder and its parents up to the workspace root,
// plus each workspace root). readTemplate only reads a path that listTemplates returns (no traversal by construction).
import * as vscode from 'vscode';
import { posix } from 'node:path';
import type { TemplateRef } from '../protocol';
import { templateDirs, templateMeta } from '../shared/templates';
import { readPrefix } from './resourcePaths';
import { fileRoots, scopedTarget } from './trust';

const MAX_TEMPLATES = 100;
const MAX_BYTES = 256 * 1024;

async function scan(document: vscode.TextDocument): Promise<{ ref: TemplateRef; uri: vscode.Uri; text: string }[]> {
  const base = document.uri;
  const docDir = vscode.Uri.joinPath(base, '..');
  const folders = vscode.workspace.workspaceFolders ?? [];
  const roots = folders.filter((f) => f.uri.scheme === base.scheme && f.uri.authority === base.authority).map((f) => f.uri.path);
  const multi = folders.length > 1;
  const out: { ref: TemplateRef; uri: vscode.Uri; text: string }[] = [];
  for (const dir of templateDirs(posix.dirname(base.path), roots)) {
    if (out.length >= MAX_TEMPLATES) break;
    const dirUri = base.with({ path: dir });
    if (!await scopedTarget(dirUri, docDir)) continue; // a symlinked .templates folder must resolve inside the workspace
    let entries: [string, vscode.FileType][];
    try {
      entries = await vscode.workspace.fs.readDirectory(dirUri);
    } catch {
      continue; // no such folder
    }
    for (const [name, type] of entries.sort((a, b) => a[0].localeCompare(b[0]))) {
      if (out.length >= MAX_TEMPLATES) break;
      if (type & vscode.FileType.SymbolicLink || !(type & vscode.FileType.File) || !/\.md$/i.test(name)) continue; // no symlinks: could point at a secret
      const uri = vscode.Uri.joinPath(dirUri, name);
      let text: string;
      try {
        if (!await scopedTarget(uri, docDir)) continue;
        const data = uri.scheme === 'file' ? await readPrefix(uri.fsPath, fileRoots(docDir), MAX_BYTES)
          : (await vscode.workspace.fs.readFile(uri)).subarray(0, MAX_BYTES);
        if (!data) continue;
        text = Buffer.from(data).toString('utf8');
      } catch {
        continue;
      }
      const meta = templateMeta(text, name);
      out.push({ uri, text, ref: { ...meta, detail: vscode.workspace.asRelativePath(uri, multi), path: uri.toString() } });
    }
  }
  return out;
}

export async function listTemplates(document: vscode.TextDocument): Promise<TemplateRef[]> {
  return (await scan(document)).map((t) => t.ref);
}

export async function readTemplate(path: string, document: vscode.TextDocument): Promise<string | null> {
  if (typeof path !== 'string' || !path) return null;
  return (await scan(document)).find((t) => t.ref.path === path)?.text ?? null;
}
