// Scoped workspace permissions for external images and privileged local file actions.
import * as vscode from 'vscode';
import { canonicalFileIn } from './resourcePaths';
import { inside } from './workspace';

export function remoteImagesAllowed(uri?: vscode.Uri) {
  return vscode.workspace.isTrusted && vscode.workspace.getConfiguration('mdEditor', uri).get<boolean>('remoteImages', false);
}

export function fileRoots(docDir?: vscode.Uri) {
  return [...(docDir ? [docDir] : []), ...(vscode.workspace.workspaceFolders ?? []).map(folder => folder.uri)]
    .filter(uri => uri.scheme === 'file').map(uri => uri.fsPath);
}

export async function scopedTarget(uri: vscode.Uri, docDir?: vscode.Uri) {
  if (uri.scheme === 'file') return !!await canonicalFileIn(uri.fsPath, fileRoots(docDir));
  return (!!docDir && inside(uri, docDir)) || (vscode.workspace.workspaceFolders ?? []).some(folder => inside(uri, folder.uri));
}
