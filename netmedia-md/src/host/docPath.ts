// The document's path as shown and copied from the editor: workspace-relative (or the file name in a standalone window).
// One implementation for the "Copy Relative Markdown Path" command and the in-page path line.
import { isAbsolute, posix, sep } from 'node:path';
import * as vscode from 'vscode';
import { pathSegments } from '../shared/docPath';

export interface DocPath {
  /** What a copy puts on the clipboard; undefined when the file has no workspace-relative path. */
  relative?: string;
  /** True when `relative` is a workspace-relative path (false: a bare file name in a window without a workspace). */
  inWorkspace: boolean;
  /** Breadcrumb segments to display (never empty for a saved file). */
  segments: string[];
}

export function relativePathFor(uri: vscode.Uri): DocPath | undefined {
  if (uri.scheme === 'untitled' || !/\.(md|markdown)$/i.test(uri.path)) return undefined;
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  const raw = folder ? vscode.workspace.asRelativePath(uri, false).split(sep).join('/')
    : vscode.workspace.workspaceFolders?.length ? undefined : posix.basename(uri.path);
  const relative = raw && !isAbsolute(raw) ? raw : undefined;
  return { relative, inWorkspace: !!folder, segments: pathSegments(relative ?? posix.basename(uri.path)) };
}

/** Copy the path to the clipboard. `message` is the confirmation (or the reason nothing was copied). */
export async function copyDocPath(uri: vscode.Uri): Promise<{ ok: boolean; message: string }> {
  const info = relativePathFor(uri);
  if (!info) return { ok: false, message: 'No path to copy for this file' };
  if (!info.relative) return { ok: false, message: 'No workspace-relative path for this file' };
  await vscode.env.clipboard.writeText(info.relative);
  return { ok: true, message: info.inWorkspace ? 'Copied relative Markdown path' : 'Copied Markdown filename' };
}
