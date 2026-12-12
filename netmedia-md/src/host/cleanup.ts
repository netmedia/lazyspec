// "Clean Up Unused Images…": scan markdown assets folders for images no markdown file references (pure scan,
// also used by the integration tests), then let the user pick which ones move to the trash.
import * as vscode from 'vscode';
import { posix } from 'node:path';
import { canonicalFileIn } from './resourcePaths';
import { EXCLUDE, IMAGE_EXTS, assetsFolder, markdownFiles, pathKey, referenceIndex, useTrash } from './workspace';

/**
 * Unreferenced image files in assets folders that belong to markdown: only `<dir>/<assetsFolder>/` where `<dir>`
 * holds a markdown file (a web project's `src/assets` used from TS/CSS is never a candidate). Nothing is changed.
 */
export async function scanUnusedImages(roots?: vscode.Uri[]): Promise<vscode.Uri[]> {
  const configured = assetsFolder();
  if (configured === undefined) return [];
  const folder = configured || 'assets';
  const scope = (roots ?? vscode.workspace.workspaceFolders?.map(f => f.uri) ?? [])
    .filter(uri => uri.scheme === 'file').map(uri => uri.fsPath);
  const exts = [...IMAGE_EXTS, ...IMAGE_EXTS.map((e) => e.toUpperCase())].join(',');
  const mdFiles = await markdownFiles(roots);
  const dirs = new Map<string, vscode.Uri>();
  for (const md of mdFiles) {
    const d = vscode.Uri.joinPath(md, '..', ...folder.split('/'));
    if (d.scheme === 'file' && await canonicalFileIn(d.fsPath, scope)) dirs.set(pathKey(d), d);
  }
  const found = (await Promise.all([...dirs.values()].map((d) => vscode.workspace.findFiles(new vscode.RelativePattern(d, `**/*.{${exts}}`), EXCLUDE, 10000)))).flat();
  const local = await Promise.all(found.map(async u => u.scheme === 'file' && await canonicalFileIn(u.fsPath, scope) ? u : undefined));
  const images = [...new Map(local.filter((u): u is vscode.Uri => !!u).map(u => [pathKey(u), u])).values()];
  const index = await referenceIndex(mdFiles);
  return images.filter((u) => !index.some((f) => f.refs.refers(u.path))).sort((a, b) => a.path.localeCompare(b.path));
}

const fmtSize = (n: number) => (n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export async function cleanUnusedImages() {
  if (!vscode.workspace.isTrusted) {
    void vscode.window.showWarningMessage('Trust this workspace to move unused images to the Trash.');
    return;
  }
  const unused = await vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: 'Scanning for unused images…' }, () => scanUnusedImages());
  if (!unused.length) {
    void vscode.window.showInformationMessage('No unused images found.');
    return;
  }
  const items = await Promise.all(
    unused.map(async (uri) => {
      const size = (await vscode.workspace.fs.stat(uri).then((s) => s.size, () => 0)) as number;
      return { label: posix.basename(uri.path), description: vscode.workspace.asRelativePath(uri), detail: fmtSize(size), picked: false, uri, size };
    }),
  );
  const qp = vscode.window.createQuickPick<(typeof items)[number]>();
  qp.title = `Unused images (${items.length}): checked ones move to the trash`;
  qp.placeholder = 'Check the images to delete, then press Enter';
  qp.canSelectMany = true;
  qp.matchOnDescription = true;
  qp.items = items;
  const chosen = await new Promise<readonly (typeof items)[number][] | undefined>((resolve) => {
    qp.onDidAccept(() => { resolve(qp.selectedItems); qp.hide(); });
    qp.onDidHide(() => resolve(undefined));
    qp.show();
  });
  qp.dispose();
  if (!chosen?.length) return;
  const stillUnused = new Set((await scanUnusedImages()).map(pathKey));
  const scope = (vscode.workspace.workspaceFolders ?? []).filter(f => f.uri.scheme === 'file').map(f => f.uri.fsPath);
  let n = 0, bytes = 0;
  for (const it of chosen) {
    try {
      if (!stillUnused.has(pathKey(it.uri)) || !await canonicalFileIn(it.uri.fsPath, scope)) continue;
      await vscode.workspace.fs.delete(it.uri, { useTrash: useTrash.value });
      n++;
      bytes += it.size;
    } catch (e) {
      void vscode.window.showErrorMessage(`Could not delete ${it.description}: ${e instanceof Error ? e.message : e}`);
    }
  }
  void vscode.window.showInformationMessage(`Moved ${n} unused image${n === 1 ? '' : 's'} (${fmtSize(bytes)}) to the trash.`);
}
