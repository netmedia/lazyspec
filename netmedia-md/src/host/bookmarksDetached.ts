// Project stored annotation selectors when the native editor or sidebar supplies a source snapshot.
import type { TextDocument } from 'vscode';
import { MAX_BYTES, type BookmarkAnchor } from '../protocol';
import { pathKey } from '../shared/imageRefs';
import type { AnnotationProject } from './bookmarksStorage';

export async function projectStoredAnchors(source: string, filename: string, project: AnnotationProject,
    anchors: readonly BookmarkAnchor[], includeAttached: boolean, current: () => boolean | Promise<boolean>) {
  if (source.length > MAX_BYTES) return;
  const regular = anchors.filter(anchor => !anchor.suggestion && (anchor.detached || includeAttached));
  if (!regular.length) return;
  const { annotationProjection, sameAnchor } = await import('./bookmarksProjection');
  const projection = await annotationProjection(source);
  const changes = new Map<BookmarkAnchor, BookmarkAnchor>();
  let checkAfter = performance.now() + 50;
  for (const saved of regular) {
    if (performance.now() >= checkAfter) {
      if (!await current()) return;
      checkAfter = performance.now() + 50;
    }
    // Without a native edit mapping, a cut must be identified by surviving selectors.
    const selector = saved.detached || saved.unanchored ? saved : { ...saved, detached: true };
    const at = await projection.relocate(selector);
    if (at ? !sameAnchor(at, saved) : !saved.detached) changes.set(saved, at ?? { ...saved, detached: true });
  }
  if (!changes.size || !await current()) return;
  let changed = false;
  for (const [saved, at] of changes) {
    const row = project.rows.get(saved.id);
    if (!row?.anchor || pathKey(row.source) !== pathKey(filename) || !sameAnchor(row.anchor, saved)) continue;
    project.put(filename, saved.id, at, false);
    changed = true;
  }
  if (changed) {
    project.publish();
    await project.flush();
  }
}

export async function retryDetached(document: TextDocument, project: AnnotationProject, anchors: readonly BookmarkAnchor[],
    current: () => boolean) {
  if (!anchors.some(anchor => anchor.detached && !anchor.suggestion)) return;
  const version = document.version;
  await projectStoredAnchors(document.getText(), document.uri.fsPath, project, anchors, false,
    () => !document.isClosed && version === document.version && current());
}
