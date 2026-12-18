// Probe annotation source files without treating permission or provider errors as deletion.
import * as vscode from 'vscode';
import type { AnnotationFile } from './bookmarksReport';

export async function annotationSourceStat(uri: vscode.Uri, verifyParentAccess = false): Promise<{ size?: number; missing?: true }> {
  try {
    const stat = await vscode.workspace.fs.stat(uri);
    return stat.type & vscode.FileType.File ? { size: stat.size } : {};
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error && error.code;
    if (code !== 'FileNotFound' && code !== 'ENOENT' && code !== 'ENOTDIR') return {};
    // An unmounted share can report ENOENT for every descendant.
    const parentUri = vscode.Uri.joinPath(uri, '..');
    const parent = await vscode.workspace.fs.stat(parentUri).then(stat => stat, () => undefined);
    if (!parent || !(parent.type & vscode.FileType.Directory)) return {};
    if (verifyParentAccess && !await vscode.workspace.fs.readDirectory(parentUri).then(() => true, () => false)) return {};
    return { missing: true };
  }
}

export async function inspectAnnotationFile(file: AnnotationFile) {
  const stat = await annotationSourceStat(file.uri);
  const sourceStatus = stat.missing ? 'file missing' : stat.size === undefined ? 'file unavailable' : undefined;
  return { file: { ...file, sourceStatus } satisfies AnnotationFile, size: stat.size };
}
