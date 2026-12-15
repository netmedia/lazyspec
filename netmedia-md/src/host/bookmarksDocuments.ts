// Inspect open and newly created documents for orphan recovery and native-editor projection.
import * as vscode from 'vscode';
import { MAX_BYTES } from '../protocol';
import { pathKey as sourceKey } from '../shared/imageRefs';
import { inside } from './workspace';
import type { AnnotationProject } from './bookmarksStorage';
import type { createAnnotationMoves } from './bookmarksMoves';
import type { AnnotationFile } from './bookmarksReport';
import type { bindSuggestions } from './bookmarksSuggestionRange';
import { pendingSuggestion } from './bookmarksSuggestionFile';
import { projectSuggestion } from './bookmarksSuggestions';
import { scopedTarget } from './trust';
import { retryDetached, projectStoredAnchors } from './bookmarksDetached';

export const anchorsOf = (project: AnnotationProject | undefined, source: string) =>
  [...project?.rows.values() ?? []].flatMap(row => sourceKey(row.source) === sourceKey(source) && row.anchor ? [row.anchor] : []);

export function annotationDocuments(base: string, initialized: Promise<void>, moves: ReturnType<typeof createAnnotationMoves>,
    projectOf: (uri: vscode.Uri) => AnnotationProject | undefined, hasView: (key: string) => boolean,
    bind: ReturnType<typeof bindSuggestions>, reportError: (reason: unknown) => void) {
  const nativeChanges = new Map<string, number>();
  const storage = vscode.Uri.file(base);
  const eligible = (doc: vscode.TextDocument) => doc.uri.scheme === 'file' && /\.(md|markdown)$/i.test(doc.uri.path) &&
    !inside(doc.uri, storage);
  let disposed = false;
  let orphanCheck: ReturnType<typeof setTimeout> | undefined;
  function checkOpenOrphans() {
    if (disposed || orphanCheck) return;
    orphanCheck = setTimeout(() => {
      orphanCheck = undefined;
      for (const doc of vscode.workspace.textDocuments) {
        if (eligible(doc) && !doc.isClosed) void moves.recover(doc, true).catch(reportError);
      }
    }, 75);
  }
  function sourceFilesChanged(created?: vscode.Uri) {
    moves.invalidate();
    checkOpenOrphans();
    if (created && !inside(created, storage)) void initialized.then(() => moves.recover(created)).catch(reportError);
  }
  async function inspect(doc: vscode.TextDocument, allowAdoption = true) {
    if (disposed || doc.isClosed || !eligible(doc)) return;
    await initialized;
    const project = projectOf(doc.uri);
    if (!project) return;
    await project.ready;
    if (disposed || doc.isClosed) return;
    const saved = anchorsOf(project, doc.uri.fsPath);
    if (allowAdoption && (!saved.length || moves.hasDeferredRename(doc.uri))) await moves.recover(doc);
    else if (!hasView(sourceKey(doc.uri.fsPath))) {
      await retryDetached(doc, project, saved, () => !disposed && !hasView(sourceKey(doc.uri.fsPath)));
    }
  }
  async function projectFile(file: AnnotationFile, size: number) {
    const filename = file.uri.fsPath, key = sourceKey(filename);
    if (hasView(key) || size > MAX_BYTES) return file;
    const changed = nativeChanges.get(key);
    if (file.anchors.length && changed === undefined && !file.anchors.some(a => a.detached || pendingSuggestion(a))) return file;
    const project = projectOf(file.uri);
    if (!project || !await scopedTarget(file.uri, vscode.Uri.file(project.root))) return file;
    const opened = () => vscode.workspace.textDocuments.find(doc => doc.uri.scheme === 'file' && sourceKey(doc.uri.fsPath) === key);
    const doc = opened();
    if (!file.anchors.length) {
      await inspect(doc ?? await vscode.workspace.openTextDocument(file.uri));
      return { ...file, anchors: anchorsOf(project, filename) };
    }
    const version = doc?.version;
    const stat = !doc && await vscode.workspace.fs.stat(file.uri);
    if (stat && stat.size > MAX_BYTES) return file;
    const source = doc?.getText() ?? await vscode.workspace.decode(await vscode.workspace.fs.readFile(file.uri), { uri: file.uri });
    const current = async () => {
      if (disposed || hasView(key) || opened() !== doc || doc?.version !== version || nativeChanges.get(key) !== changed) return false;
      if (!stat) return true;
      const now = await vscode.workspace.fs.stat(file.uri);
      return stat.mtime === now.mtime && stat.size === now.size;
    };
    await projectStoredAnchors(source, filename, project, file.anchors, changed !== undefined, current);
    if (changed !== undefined && await current()) nativeChanges.delete(key);
    return { ...file, anchors: anchorsOf(project, filename).map(anchor => projectSuggestion(source, anchor, bind)) };
  }
  function dispose() {
    disposed = true;
    clearTimeout(orphanCheck);
  }
  return { eligible, inspect, projectFile, sourceFilesChanged, checkOpenOrphans, nativeChanges, dispose };
}
