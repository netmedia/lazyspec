// Persist per-document bookmarks and route Word View commands and Quick Picks.
import * as vscode from 'vscode';
import { isBookmarkAnchor, MAX_BOOKMARKS, MAX_BYTES, type BookmarkAnchor, type BookmarkCommand, type BookmarkItem, type BookmarkMessage, type HostMessage } from '../protocol';
import { inside, MD_GLOB } from './workspace';

const PREFIX = 'mdEditor.bookmarks:';
const previewLimit = 160;
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object';
const integer = (value: unknown, max = Number.MAX_SAFE_INTEGER): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
const shortText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const id = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value);
const location = (value: Record<string, unknown>) => id(value.id) && integer(value.index, MAX_BYTES) &&
  integer(value.offset, MAX_BYTES) && shortText(value.preview, previewLimit);
const item = (value: unknown): value is BookmarkItem => object(value) && location(value) && shortText(value.path, 480);

function list<T extends { id: string }>(value: unknown, accepts: (entry: unknown) => entry is T): value is T[] {
  return Array.isArray(value) && value.length <= MAX_BOOKMARKS && value.every(accepts) &&
    new Set(value.map(entry => entry.id)).size === value.length;
}

export function isBookmarkMessage(value: unknown): value is BookmarkMessage {
  if (!object(value)) return false;
  switch (value.type) {
    case 'bookmarkPut': return isBookmarkAnchor(value.anchor);
    case 'bookmarkRemove': return id(value.id);
    case 'bookmarkRelocate': return integer(value.revision) && integer(value.documentVersion) && list(value.anchors, isBookmarkAnchor);
    case 'bookmarkItems': return list(value.items, item);
    default: return false;
  }
}

type States = Pick<vscode.ExtensionContext, 'workspaceState' | 'globalState'>;
type State = Pick<vscode.Memento, 'get' | 'update' | 'keys'>;

export function bookmarkStorage(states: States, inWorkspace: (uri: vscode.Uri) => boolean) {
  const stateFor = (uri: vscode.Uri): State => inWorkspace(uri) ? states.workspaceState : states.globalState;
  const setting = (uri: vscode.Uri) => PREFIX + uri.toString();
  return {
    load(uri: vscode.Uri): BookmarkAnchor[] {
      const value = stateFor(uri).get<unknown>(setting(uri));
      return list(value, isBookmarkAnchor) ? value : [];
    },
    save(uri: vscode.Uri, anchors: BookmarkAnchor[]) {
      return stateFor(uri).update(setting(uri), anchors.length ? anchors : undefined);
    },
    async forgetDeleted(root: vscode.Uri) {
      for (const state of [states.workspaceState, states.globalState]) {
        for (const key of state.keys()) {
          if (!key.startsWith(PREFIX)) continue;
          const uri = vscode.Uri.parse(key.slice(PREFIX.length));
          if (inside(uri, root)) await state.update(key, undefined);
        }
      }
    },
  };
}

export function bookmarkPicks(items: readonly BookmarkItem[]) {
  return [...items].sort((a, b) => a.index - b.index || a.offset - b.offset).map(item => ({
    id: item.id,
    label: item.path || 'Document',
    description: item.preview,
  }));
}

type Action = BookmarkCommand | 'clear';
export const BOOKMARK_COMMANDS: ReadonlyArray<readonly [string, Action]> = [
  ['mdEditor.toggleBookmark', 'toggle'],
  ['mdEditor.nextBookmark', 'next'],
  ['mdEditor.previousBookmark', 'previous'],
  ['mdEditor.listBookmarks', 'list'],
  ['mdEditor.clearBookmarks', 'clear'],
];

interface View {
  post: (message: HostMessage) => void;
  active: () => boolean;
  ready: boolean;
  picking: boolean;
}
interface FileBookmarks {
  uri: vscode.Uri;
  anchors: BookmarkAnchor[];
  revision: number;
  views: Set<View>;
  writes: Promise<void>;
  watcher?: vscode.FileSystemWatcher;
  deleted?: boolean;
}

export function createBookmarks(context: vscode.ExtensionContext) {
  const isInWorkspace = (uri: vscode.Uri) => !!vscode.workspace.getWorkspaceFolder(uri);
  const storage = bookmarkStorage(context, isInWorkspace);
  const files = new Map<string, FileBookmarks>();
  const send = (file: FileBookmarks, view: View) => {
    if (view.ready) view.post({ type: 'bookmarksState', revision: file.revision, anchors: file.anchors });
  };
  const publish = (file: FileBookmarks) => file.views.forEach(view => send(file, view));

  async function change(file: FileBookmarks, anchors: BookmarkAnchor[]) {
    file.anchors = anchors;
    file.revision++;
    publish(file);
    const write = file.writes.catch(() => {}).then(async () => { if (!file.deleted) await storage.save(file.uri, anchors); });
    file.writes = write;
    await write;
  }

  const forget = async (uri: vscode.Uri) => {
    const deleted = [...files.values()].filter(file => inside(file.uri, uri));
    for (const file of deleted) {
      if (file.deleted) continue;
      file.deleted = true;
      file.anchors = [];
      file.revision++;
      publish(file);
    }
    await Promise.allSettled(deleted.map(file => file.writes));
    await storage.forgetDeleted(uri);
  };
  const forgetQuietly = (uri: vscode.Uri) => { void forget(uri).catch(() => {}); };
  const watcher = vscode.workspace.createFileSystemWatcher(MD_GLOB, true, true);
  context.subscriptions.push(watcher, watcher.onDidDelete(forgetQuietly),
    vscode.workspace.onDidDeleteFiles(event => event.files.forEach(forgetQuietly)),
    { dispose: () => files.forEach(file => file.watcher?.dispose()) });

  return (document: vscode.TextDocument, post: View['post'], active: View['active']) => {
    const { uri } = document;
    const key = uri.toString();
    let file = files.get(key);
    if (!file) {
      file = { uri, anchors: storage.load(uri), revision: 0, views: new Set(), writes: Promise.resolve() };
      if (!document.isUntitled && !isInWorkspace(uri)) {
        const parent = vscode.Uri.joinPath(uri, '..');
        file.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(parent, '*'), true, true);
        file.watcher.onDidDelete(deleted => { if (inside(uri, deleted)) forgetQuietly(deleted); });
      }
      files.set(key, file);
    }
    const current = file;
    const view: View = { post, active, ready: false, picking: false };
    current.views.add(view);

    return {
      start() { view.ready = true; send(current, view); },
      documentAccepted() {
        if (view.ready && current.anchors.length) view.post({ type: 'bookmarkDocumentVersion', version: document.version });
      },
      dispose() {
        view.ready = false;
        current.views.delete(view);
        const release = () => {
          if (!current.views.size && current.writes === pending) {
            current.watcher?.dispose();
            files.delete(key);
          }
        };
        const pending = current.writes;
        void pending.then(release, release);
      },
      async command(action: Action) {
        if (!view.ready || !view.active() || current.deleted) return;
        if (action === 'clear') {
          if (current.anchors.length) await change(current, []);
        } else view.post({ type: 'bookmarkCommand', action });
      },
      async receive(message: BookmarkMessage) {
        if (!view.ready || current.deleted) return;
        const { anchors } = current;
        switch (message.type) {
          case 'bookmarkPut': {
            if (anchors.length >= MAX_BOOKMARKS || anchors.some(a => a.id === message.anchor.id)) return send(current, view);
            return change(current, [...anchors, message.anchor]);
          }
          case 'bookmarkRemove': {
            const remaining = anchors.filter(a => a.id !== message.id);
            if (remaining.length !== anchors.length) await change(current, remaining);
            return;
          }
          case 'bookmarkRelocate': {
            if (message.revision !== current.revision || message.documentVersion !== document.version ||
                message.anchors.some(a => !anchors.some(old => old.id === a.id))) return;
            return change(current, message.anchors);
          }
          case 'bookmarkItems': {
            if (view.picking || !view.active()) return;
            const picks = bookmarkPicks(message.items.filter(entry => anchors.some(a => a.id === entry.id)));
            if (!picks.length) { vscode.window.setStatusBarMessage('No bookmarks in this file', 2000); return; }
            view.picking = true;
            try {
              const pick = await vscode.window.showQuickPick(picks, { placeHolder: 'Jump to a bookmark', matchOnDescription: true });
              if (pick && view.ready && current.anchors.some(a => a.id === pick.id)) view.post({ type: 'bookmarkJump', id: pick.id });
            } finally { view.picking = false; }
          }
        }
      },
    };
  };
}
