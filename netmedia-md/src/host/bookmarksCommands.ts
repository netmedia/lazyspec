// Select a project for import, search or reporting, and route report links to existing annotations.
import * as vscode from 'vscode';
import * as path from 'node:path';
import type { AnnotationViewApi } from './bookmarksView';
import type { AnnotationProject } from './bookmarksStorage';
import { annotationSource, importNetmediaTodo } from './bookmarksTodoImport';
import { ANNOTATION_LINK_ROUTE, annotationSearchItems, renderAnnotationReport } from './bookmarksReport';
import { linkAuthority } from './markdownPreviewLinks';
import { canonicalFileIn } from './resourcePaths';

function within(file: vscode.Uri, scope: vscode.Uri): boolean {
  if (file.scheme !== scope.scheme || file.authority !== scope.authority) return false;
  const tail = path.relative(scope.fsPath, file.fsPath);
  return tail !== '..' && !tail.startsWith('..' + path.sep) && !path.isAbsolute(tail);
}

export function setupAnnotationCommands(context: vscode.ExtensionContext, api: AnnotationViewApi,
    ready: () => Promise<unknown>, projectFor: (root: string, name?: string) => AnnotationProject, log: vscode.OutputChannel) {
  const workspaceFolders = () => (vscode.workspace.workspaceFolders ?? []).filter(folder => folder.uri.scheme === 'file');
  const active = () => {
    const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
    return input instanceof vscode.TabInputCustom ? input.uri : vscode.window.activeTextEditor?.document.uri;
  };
  async function pickProject() {
    const folders = workspaceFolders();
    const current = active();
    const folder = current && vscode.workspace.getWorkspaceFolder(current);
    if (folder?.uri.scheme === 'file') return folder;
    if (folders.length === 1) return folders[0];
    if (folders.length) return (await vscode.window.showQuickPick(folders.map(folder => ({ label: folder.name, folder })),
      { placeHolder: 'Choose a project' }))?.folder;
  }
  const linkFor = (uri: vscode.Uri, id: string) => vscode.Uri.from({
    scheme: vscode.env.uriScheme, authority: linkAuthority, path: ANNOTATION_LINK_ROUTE,
    query: JSON.stringify([uri.toString(), id]),
  }).toString();

  async function runImport(folder: vscode.WorkspaceFolder, automatic: boolean) {
    await ready();
    const project = projectFor(folder.uri.fsPath, folder.name);
    const privateFolder = vscode.Uri.joinPath(context.globalStorageUri, '..', 'netmedia.todo', 'review-marks');
    const result = await importNetmediaTodo(project, privateFolder.fsPath, source => {
      const owner = vscode.workspace.getWorkspaceFolder(vscode.Uri.file(source));
      return owner?.uri.toString() === folder.uri.toString();
    }, automatic);
    if (!result) return;
    const message = `Netmedia TODO import for ${folder.name}. Imported ${result.added}, already imported ${result.known}, skipped ${result.skipped} marks across ${result.skippedFiles} non-Markdown files.`;
    log.appendLine(message);
    void vscode.window.showInformationMessage(message);
  }
  const onError = (reason: unknown) => {
    const message = 'Annotation command failed. ' + (reason instanceof Error ? reason.message : String(reason));
    log.appendLine(message);
    void vscode.window.showWarningMessage(message);
  };
  function register(name: string, action: (scope?: vscode.Uri) => Promise<void>) {
    context.subscriptions.push(vscode.commands.registerCommand('mdEditor.annotations.' + name, (scope?: vscode.Uri) =>
      action(scope).catch(onError)));
  }
  register('importTodo', async () => {
    const folder = await pickProject();
    if (folder) await runImport(folder, false);
    else if (!workspaceFolders().length) void vscode.window.showInformationMessage('Open a workspace folder to import Netmedia TODO notes.');
  });
  register('report', async scope => {
    if (typeof scope?.fsPath !== 'string') scope = (await pickProject())?.uri ?? (!workspaceFolders().length ? active() : undefined);
    if (!scope) return;
    await ready();
    const files = api.files().filter(file => within(file.uri, scope));
    const { annotationAnchorStates } = await import('./bookmarksProjection');
    const content = await renderAnnotationReport(files, uri => vscode.workspace.asRelativePath(uri), async file => {
      const root = vscode.workspace.getWorkspaceFolder(file.uri)?.uri.fsPath ?? path.dirname(file.uri.fsPath);
      try {
        const source = await annotationSource(file.uri, root);
        return source === undefined ? [] : await annotationAnchorStates(source, file.anchors);
      } catch (reason) {
        log.appendLine('Could not inspect an annotation source. ' + String(reason));
        return [];
      }
    }, linkFor);
    const document = await vscode.workspace.openTextDocument({ language: 'markdown', content });
    await vscode.window.showTextDocument(document, { preview: false });
  });
  register('search', async () => {
    const folder = await pickProject();
    const scope = folder?.uri ?? (!workspaceFolders().length && active());
    if (!scope) return;
    await ready();
    const files = api.files().filter(file => folder
      ? vscode.workspace.getWorkspaceFolder(file.uri)?.uri.toString() === scope.toString()
      : within(file.uri, scope));
    const picks = annotationSearchItems(files, uri => vscode.workspace.asRelativePath(uri));
    if (!picks.length) { void vscode.window.showInformationMessage('No annotations in this project.'); return; }
    const pick = await vscode.window.showQuickPick(picks, { title: 'Search Annotations', matchOnDescription: true, matchOnDetail: true });
    if (pick) {
      const root = folder?.uri.fsPath ?? path.dirname(pick.uri.fsPath);
      if (await canonicalFileIn(pick.uri.fsPath, [root])) await api.open(pick.uri, pick.id, 'jump');
      else void vscode.window.showInformationMessage('This annotation’s source file is unavailable.');
    }
  });

  // Migration is background work. Opening a document does not wait on it or edit its text.
  function importOnOpen(folders: readonly vscode.WorkspaceFolder[]) {
    for (const folder of folders) if (folder.uri.scheme === 'file') void runImport(folder, true).catch(onError);
  }
  if (context.extensionMode !== vscode.ExtensionMode.Test) {
    importOnOpen(workspaceFolders());
    context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(event => importOnOpen(event.added)));
  }

  return async (uri: vscode.Uri) => {
    if (uri.scheme !== vscode.env.uriScheme || uri.authority !== linkAuthority || uri.path !== ANNOTATION_LINK_ROUTE) return;
    let data: unknown;
    try { data = JSON.parse(uri.query); }
    catch { return; }
    if (!Array.isArray(data) || data.length !== 2 || typeof data[0] !== 'string' || typeof data[1] !== 'string') return;
    await ready();
    const file = api.files().find(file => file.uri.toString() === data[0] && file.anchors.some(anchor => anchor.id === data[1]));
    if (!file) return;
    const root = vscode.workspace.getWorkspaceFolder(file.uri)?.uri.fsPath ?? path.dirname(file.uri.fsPath);
    if (await canonicalFileIn(file.uri.fsPath, [root])) await api.open(file.uri, data[1], 'jump');
  };
}
