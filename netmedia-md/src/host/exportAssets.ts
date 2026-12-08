// One export asset policy shared by PDF and Word, plus the native preflight confirmation.
import * as vscode from 'vscode';
import { posix } from 'node:path';
import { localTarget } from './links';
import { readBoundedFile } from './resourcePaths';
import { fileRoots } from './trust';
import { sniffImage } from '../shared/imageMagic';
import type { ExportWarnings } from '../protocol';

const mimeByExt: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml' };

export function exportImages(document: vscode.TextDocument) {
  const dir = vscode.Uri.joinPath(document.uri, '..');
  const roots = fileRoots(dir);
  return async (src: string, limit: number) => {
    const target = localTarget(src, dir);
    if (target?.scheme !== 'file' || target.authority !== dir.authority) return;
    const extension = posix.extname(target.path).slice(1).toLowerCase();
    if (!Object.hasOwn(mimeByExt, extension)) return;
    // readBoundedFile resolves the real path and requires it inside the allowed roots; the bytes must then be a real image
    const data = await readBoundedFile(target.fsPath, roots, limit).catch(() => undefined);
    const mime = data && sniffImage(data);
    return data && mime ? { data, mime } : undefined;
  };
}

export async function confirmExport(w: ExportWarnings): Promise<boolean> {
  const issues = [
    w.omittedImages && `${w.omittedImages} image(s) could not be embedded.`,
    w.diagramsAsSource && `${w.diagramsAsSource} Mermaid diagram(s) will use source text.`,
    w.reducedGraphics && `${w.reducedGraphics} graphic(s) may shrink substantially to fit the page.`,
  ].filter(Boolean).join('\n');
  if (!issues) return true;
  return await vscode.window.showWarningMessage('Some content will look different in the export.',
    { modal: true, detail: issues }, 'Export Anyway') === 'Export Anyway';
}
