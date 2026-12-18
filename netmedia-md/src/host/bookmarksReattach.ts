// Route an explicit sidebar reattachment to the selection in the active Word View.
import * as vscode from 'vscode';
import type { BookmarkAnchor, BookmarkMessage, HostMessage } from '../protocol';
import { ghostSourceHash } from '../shared/ghostSource';
import type { AnnotationProject } from './bookmarksStorage';
import { pathKey } from '../shared/imageRefs';

interface View { post(message: HostMessage): void; active(): boolean; ready: boolean }
interface FileViews {
  uri: vscode.Uri;
  document: vscode.TextDocument;
  project?: AnnotationProject;
  views: ReadonlySet<View>;
}
type Request = { requestId: number; source: string; project: AnnotationProject; anchor: BookmarkAnchor };
type Reply = Extract<BookmarkMessage, { type: 'annotationReattachTarget' }>;

export function manualReattachment() {
  const pending = new WeakMap<View, Request>();
  let sequence = 0;
  return {
    request(files: Iterable<FileViews>, uri: vscode.Uri, project: AnnotationProject, anchor: BookmarkAnchor): boolean {
      for (const file of files) {
        const view = [...file.views].find(view => view.ready && view.active());
        if (!view) continue;
        if (!file.project || pathKey(file.uri.fsPath) === pathKey(uri.fsPath)) return false;
        const requestId = ++sequence;
        pending.set(view, { requestId, source: uri.fsPath, project, anchor });
        view.post({ type: 'annotationReattachRequest', requestId, id: anchor.id });
        return true;
      }
      return false;
    },
    async accept(view: View, file: FileViews, reply: Reply): Promise<void> {
      const request = pending.get(view);
      if (!request || request.requestId !== reply.requestId || request.anchor.id !== reply.anchor.id) return;
      pending.delete(view);
      const destination = file.project;
      if (!destination || !view.ready || !view.active()) return;
      const version = file.document.version;
      if (reply.sourceHash === ghostSourceHash(file.document.getText())) {
        // The reply supplies only the new location. Authorship, conversation and status stay with the original row.
        const { index, offset, fingerprint, preview, section, quote, endQuote, position, targetNode, element } = reply.anchor;
        const replacement = { ...request.anchor, index, offset, fingerprint, preview, section, quote, endQuote, position,
          targetNode, element, detached: undefined, unanchored: undefined };
        const valid = async () => file.project === destination && file.document.version === version && view.ready && view.active();
        if (await request.project.moveRow(request.anchor.id, request.source, destination, file.uri.fsPath,
          request.anchor, replacement, valid)) return;
      }
      void vscode.window.showInformationMessage('The annotation or its target changed. Select the target and use Re-attach Here again.');
    },
  };
}
