// Connect one visual Markdown panel to Netmedia TODO's local ghost-note API.
import * as vscode from 'vscode';
import type { GhostKind, GhostMark, GhostOperation, HostMessage } from '../protocol';
import { ghostSourceHash } from '../shared/ghostSource';

interface GhostNotesApi {
  readonly version: 2;
  readonly onDidChange: vscode.Event<void>;
  add(uri: vscode.Uri, version: number, from: number, to: number, id: string, kind: GhostKind, note: string): Promise<void>;
  change(uri: vscode.Uri, id: string, action: 'resolve' | 'delete' | 'update', note?: string): Promise<void>;
  list(document: vscode.TextDocument): Promise<readonly GhostMark[]>;
  isNoteFile?(uri: vscode.Uri): boolean;
  openNoteSource?(uri: vscode.Uri): Promise<void>;
}

export function ghostNotes(document: vscode.TextDocument, panel: vscode.WebviewPanel, post: (m: HostMessage) => void) {
  let api: GhostNotesApi | undefined;
  let changed: vscode.Disposable | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let initialized = false;
  let isNoteFile = false;
  const refresh = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void send().catch(() => undefined);
    }, 75);
  };
  const editorChanges = vscode.workspace.onDidChangeTextDocument(event => {
    if (initialized && event.document === document && event.contentChanges.length) refresh();
  });
  const visibility = panel.onDidChangeViewState(() => {
    if (initialized && panel.visible) refresh();
  });
  panel.onDidDispose(() => {
    closed = true;
    clearTimeout(timer);
    changed?.dispose();
    editorChanges.dispose();
    visibility.dispose();
  });

  async function send() {
    if (closed || !api || isNoteFile) return;
    const version = document.version;
    const hash = ghostSourceHash(document.getText());
    const marks = await api.list(document);
    if (!closed && version === document.version) {
      post({ type: 'ghostNotes', available: true, hash, marks: marks.slice(0, 500) });
    }
  }

  return {
    async start() {
      if (!initialized) {
        initialized = true;
        const extension = vscode.extensions.getExtension<GhostNotesApi>('netmedia.todo');
        if (extension && !document.isUntitled && vscode.workspace.getWorkspaceFolder(document.uri)) {
          const candidate = await extension.activate();
          if (candidate?.version === 2 && !closed) {
            api = candidate;
            isNoteFile = api.isNoteFile?.(document.uri) === true;
            if (isNoteFile) post({ type: 'ghostNoteLink' });
            else changed = api.onDidChange(refresh);
          }
        }
      }
      await send();
    },
    async goToSelection() {
      if (panel.visible && !closed && isNoteFile) await api?.openNoteSource?.(document.uri);
    },
    async perform(operation: GhostOperation) {
      let error: string | undefined;
      try {
        if (!api || closed) throw new Error('Ghost notes are unavailable.');
        if (operation.type === 'addGhostNote') {
          const source = document.getText();
          if (ghostSourceHash(source) !== operation.hash || source.slice(operation.from, operation.to) !== operation.text) {
            throw new Error('The selected Markdown changed. Select it again to add a new ghost note.');
          }
          await api.add(document.uri, document.version, operation.from, operation.to, operation.id, operation.kind, operation.note);
        } else if (operation.type === 'updateGhostNote') {
          await api.change(document.uri, operation.id, 'update', operation.note);
        } else {
          await api.change(document.uri, operation.id, operation.action);
        }
      } catch (reason) {
        error = reason instanceof Error ? reason.message : 'The ghost note could not be saved.';
      }
      if (!closed) post({ type: 'ghostNoteResult', requestId: operation.requestId, error });
      if (!error) refresh();
    },
  };
}
