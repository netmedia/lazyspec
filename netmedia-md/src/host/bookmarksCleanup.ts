// Confirm explicit cleanup and undo the batch using the original sidecar bytes.
import * as vscode from 'vscode';
import { MAX_BYTES, type AnnotationType, type BookmarkAnchor } from '../protocol';
import type { AnnotationProject } from './bookmarksStorage';
import type { SavedAnnotation } from './bookmarksStorageFormat';
import type { AnnotationViewApi } from './bookmarksView';
import { annotationSourceStat } from './bookmarksSourceStat';
import { annotationSource } from './bookmarksTodoImport';
import { pathKey } from './workspace';

type Removal = { project: AnnotationProject; saved: SavedAnnotation };
const plurals: Record<AnnotationType, string> = {
  bookmark: 'bookmarks', comment: 'comments', todo: 'todos', bug: 'bugs', question: 'questions',
  draft: 'drafts', check: 'checks', note: 'notes', suggestion: 'suggestions',
};

function lost(anchor: BookmarkAnchor, missing: boolean) {
  if (anchor.type === 'suggestion') return missing && (anchor.status === 'applied' || anchor.status === 'discarded');
  return missing || !!anchor.detached;
}

function confirmation(rows: readonly Removal[]) {
  const counts = new Map<string, { count: number; singular: string; plural: string }>();
  for (const { saved: { anchor } } of rows) {
    const type = anchor.type ?? 'bookmark';
    const withNotes = type === 'comment' && !!(anchor.note || anchor.replies?.length);
    const key = withNotes ? 'commentWithNotes' : type;
    const plural = plurals[type];
    const suffix = withNotes ? ' with notes or replies' : '';
    const group = counts.get(key) ?? { count: 0, singular: plural.slice(0, -1) + suffix, plural: plural + suffix };
    group.count++;
    counts.set(key, group);
  }
  const detail = [...counts.values()].map(({ count, singular, plural }) => `${count} ${count === 1 ? singular : plural}`).join(', ');
  return `Remove ${rows.length} lost ${rows.length === 1 ? 'annotation' : 'annotations'} (${detail})?`;
}

export async function offerAnnotationUndo(message: string, restore: () => Promise<void>) {
  if (await vscode.window.showInformationMessage(message, 'Undo') === 'Undo') await restore();
}

export function setupLostAnnotationCommands(context: vscode.ExtensionContext, api: AnnotationViewApi,
    projectOf: (uri: vscode.Uri) => AnnotationProject | undefined, reportError: (reason: unknown) => void) {
  async function candidates(scope?: vscode.Uri): Promise<Removal[]> {
    const files = api.files().filter(file => !scope || pathKey(file.uri) === pathKey(scope));
    const rows = await Promise.all(files.map(async file => {
      const project = projectOf(file.uri);
      if (!project) return [];
      const stat = await annotationSourceStat(file.uri, true);
      if (!stat.missing && stat.size === undefined) return [];
      const possible = file.anchors.flatMap(anchor => {
        const row = project.rows.get(anchor.id);
        if (!row?.anchor || !row.filename || row.raw === undefined || row.dirty ||
            pathKey(vscode.Uri.file(row.source)) !== pathKey(file.uri) || !lost(row.anchor, !!stat.missing)) return [];
        return [{ project, saved: { ...row, anchor: row.anchor, filename: row.filename, raw: row.raw } }];
      });
      if (stat.missing || !possible.length) return possible;
      try {
        const document = vscode.workspace.textDocuments.find(doc => pathKey(doc.uri) === pathKey(file.uri));
        const version = document?.version;
        const source = await annotationSource(file.uri, project.root);
        if (source === undefined || source.length > MAX_BYTES) return [];
        const { annotationAnchorStates } = await import('./bookmarksProjection');
        const attached = await annotationAnchorStates(source, possible.map(({ saved }) => saved.anchor));
        return document?.version === version ? possible.filter((_, index) => !attached[index]) : [];
      } catch (reason) {
        reportError(reason);
        return [];
      }
    }));
    return rows.flat();
  }

  async function remove(scope?: vscode.Uri) {
    await api.refresh();
    const selected = await candidates(scope);
    if (!selected.length) {
      void vscode.window.showInformationMessage('No lost annotations to remove.');
      return;
    }
    if (await vscode.window.showWarningMessage(confirmation(selected), { modal: true }, 'Remove') !== 'Remove') return;

    await api.refresh();
    const current = new Map((await candidates(scope)).map(({ saved }) => [saved.anchor, saved.raw]));
    const groups = new Map<AnnotationProject, { saved: SavedAnnotation; finished: () => boolean }[]>();
    for (const { project, saved } of selected) {
      if (current.get(saved.anchor) !== saved.raw) continue;
      const finished = project.removeExact(saved);
      if (!finished) continue;
      const group = groups.get(project) ?? [];
      group.push({ saved, finished });
      groups.set(project, group);
    }
    const removed = await Promise.all([...groups].map(async ([project, group]) => {
      project.publish();
      await project.flush().catch(reportError);
      const rows = group.filter(({ finished }) => finished()).map(({ saved }) => saved);
      if (rows.length !== group.length) project.publish();
      return { project, rows };
    }));
    const count = removed.reduce((total, { rows }) => total + rows.length, 0);
    const skipped = selected.length - count;
    const detail = skipped ? ` Skipped ${skipped}.` : '';
    if (!count) {
      void vscode.window.showInformationMessage('No lost annotations were removed.');
      return;
    }
    await offerAnnotationUndo(`Removed ${count} lost ${count === 1 ? 'annotation' : 'annotations'}.` + detail, async () => {
      await Promise.all(removed.map(({ project, rows }) => project.restoreRemoved(rows, reportError)));
    });
  }

  const run = (scope?: vscode.Uri) => remove(scope).catch(reason => {
    reportError(reason);
    void vscode.window.showWarningMessage('Could not remove lost annotations.');
  });
  context.subscriptions.push(
    vscode.commands.registerCommand('mdEditor.annotations.removeLost', () => run()),
    vscode.commands.registerCommand('mdEditor.annotations.removeLostInFile', (row?: { kind: string; uri?: vscode.Uri }) => {
      if (row?.kind === 'file' && row.uri?.scheme === 'file') return run(row.uri);
    }),
  );
}
