// Home-folder annotation sidecars, live project snapshots and commands for each Word View.
import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { homedir } from 'node:os';
import { isDeepStrictEqual } from 'node:util';
import { annotationCanResolve, isBookmarkAnchor, MAX_BOOKMARKS, MAX_BYTES, MAX_SUGGESTION_TEXT, VIEW_TYPE, type BookmarkAnchor, type BookmarkCommand, type BookmarkItem, type BookmarkMessage, type HostMessage } from '../protocol';
import { annotationFiles, bookmarkPicks, setupAnnotationsView, type AnnotationViewApi } from './bookmarksView';
import { AnnotationProject, identity, missing, type Row } from './bookmarksStorage';
import { ghostSourceHash } from '../shared/ghostSource';
import { projectSuggestion, suggestionReview } from './bookmarksSuggestions';
import { bindSuggestions, locateSuggestion } from './bookmarksSuggestionRange';
import { pendingSuggestion } from './bookmarksSuggestionFile';
import { scopedTarget } from './trust';
import { setupAnnotationCommands } from './bookmarksCommands';
export { AnnotationProject } from './bookmarksStorage';

const PREFIX = 'mdEditor.bookmarks:';
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const integer = (v: unknown, max = Number.MAX_SAFE_INTEGER): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const short = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9-]{1,64}$/.test(v);
function list<T extends { id: string }>(v: unknown, accept: (entry: unknown) => entry is T): v is T[] {
  return Array.isArray(v) && v.length <= MAX_BOOKMARKS && v.every(accept) && new Set(v.map(entry => entry.id)).size === v.length;
}
const item = (v: unknown): v is BookmarkItem => object(v) && id(v.id) && integer(v.index, MAX_BYTES) &&
  integer(v.offset, MAX_BYTES) && short(v.preview, 160) && short(v.path, 480) && (v.name === undefined || short(v.name, 60));
export function isBookmarkMessage(v: unknown): v is BookmarkMessage {
  if (!object(v)) return false;
  switch (v.type) {
    case 'suggestionSave': {
      const t = v.target;
      return id(v.id) && integer(v.revision) && short(v.proposed, MAX_SUGGESTION_TEXT) &&
        (v.reason === undefined || short(v.reason, 16384)) && (t === undefined ||
        (object(t) && integer(t.from) && integer(t.to) && t.from < t.to && short(t.original, MAX_SUGGESTION_TEXT) &&
          t.original.length === t.to - t.from && integer(t.sourceHash, 0xffffffff)));
    }
    case 'suggestionAction': return id(v.id) && integer(v.revision) &&
      (v.action === 'discard' || v.action === 'undo' || ((v.action === 'apply' || v.action === 'preview') && integer(v.sourceHash, 0xffffffff)));
    case 'suggestionApplyAll': return integer(v.sourceHash, 0xffffffff);
    case 'bookmarkPut': return isBookmarkAnchor(v.anchor);
    case 'annotationPut': return integer(v.revision) && isBookmarkAnchor(v.anchor) && v.anchor.type !== undefined;
    case 'annotationReply': return id(v.id) && short(v.text, 16384) && !!v.text.trim();
    case 'bookmarkRemove': return id(v.id);
    case 'bookmarkRelocate': return integer(v.revision) && integer(v.documentVersion) && list(v.anchors, isBookmarkAnchor);
    case 'bookmarkItems': return list(v.items, item);
    default: return false;
  }
}
type Action = BookmarkCommand | 'clear';
export const BOOKMARK_COMMANDS: ReadonlyArray<readonly [string, Action]> = [
  ['mdEditor.toggleBookmark', 'toggle'], ['mdEditor.addAnnotation', 'add'], ['mdEditor.renameAnnotation', 'rename'],
  ['mdEditor.setAnnotationType', 'setType'], ['mdEditor.nextBookmark', 'next'], ['mdEditor.previousBookmark', 'previous'],
  ['mdEditor.listBookmarks', 'list'], ['mdEditor.clearBookmarks', 'clear'],
  ['mdEditor.suggestEdit', 'suggest'], ['mdEditor.applyAllSuggestions', 'applySuggestions'], ['mdEditor.copyWithNotes', 'copyWithNotes'],
];
interface View { post(message: HostMessage): void; active(): boolean; ready: boolean }
interface FileViews { uri: vscode.Uri; document: vscode.TextDocument; sourceHash?: number; projectedVersion?: number; target?: string; project?: AnnotationProject; anchors: BookmarkAnchor[]; revision: number; views: Set<View> }
export function createBookmarks(context: vscode.ExtensionContext, base = path.join(context.extensionMode === vscode.ExtensionMode.Test ? context.globalStorageUri.fsPath : homedir(), '.netmedia.md'), author = identity) {
  const log = vscode.window.createOutputChannel('netmedia.md Annotations');
  const bind = bindSuggestions();
  const review = suggestionReview(context, bind);
  const projects = new Map<string, AnnotationProject>();
  const files = new Map<string, FileViews>();
  const pending = new Map<string, HostMessage>();
  let show = false;
  let sidebar: { changed(): void } | undefined;
  const projectFor = (root: string, name?: string) => {
    const key = root + '\0' + (name ?? '');
    let project = projects.get(key);
    if (!project) {
      project = new AnnotationProject(root, name, base, notify, text => log.appendLine(text), author);
      projects.set(key, project);
    }
    return project;
  };
  function projectOf(uri: vscode.Uri) {
    if (uri.scheme !== 'file') return;
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    return projectFor(folder?.uri.fsPath ?? path.dirname(uri.fsPath), folder?.name);
  }
  const anchorsOf = (project: AnnotationProject | undefined, source: string) =>
    [...project?.rows.values() ?? []].flatMap(row => row.source === source && row.anchor ? [row.anchor] : []);
  const send = (file: FileViews, view: View) => {
    if (view.ready) view.post({ type: 'bookmarksState', revision: file.revision, anchors: file.anchors,
      ...(file.sourceHash !== undefined ? { sourceHash: file.sourceHash } : {}) });
  };
  function update(file: FileViews) {
    const source = file.uri.fsPath;
    file.project = projectOf(file.uri);
    const saved = anchorsOf(file.project, source).filter(a => !a.suggestion || pendingSuggestion(a));
    const visible = saved.slice(0, MAX_BOOKMARKS);
    // Keep visual work bounded. Search and report links can reveal an annotation beyond the overlay limit.
    const target = file.target && saved.find(a => a.id === file.target);
    if (target && !visible.includes(target)) visible[MAX_BOOKMARKS - 1] = target;
    const suggestions = visible.some(pendingSuggestion);
    const markdown = suggestions ? file.document.getText() : undefined;
    const anchors = visible.map(a => a.suggestion && markdown !== undefined ? projectSuggestion(markdown, a, bind) : a);
    const sourceHash = markdown === undefined ? undefined : ghostSourceHash(markdown);
    file.projectedVersion = file.document.version;
    if (isDeepStrictEqual(file.anchors, anchors) && file.sourceHash === sourceHash) return;
    file.anchors = anchors;
    file.sourceHash = sourceHash;
    file.revision++;
    file.views.forEach(view => send(file, view));
  }
  function notify() {
    files.forEach(update);
    sidebar?.changed();
  }
  const discover = () => Promise.all((vscode.workspace.workspaceFolders ?? [])
    .filter(f => f.uri.scheme === 'file').map(f => projectFor(f.uri.fsPath, f.name).ready));
  async function migrate() {
    await discover();
    for (const state of [context.workspaceState, context.globalState]) {
      for (const key of state.keys().filter(key => key.startsWith(PREFIX))) {
        const uri = vscode.Uri.parse(key.slice(PREFIX.length));
        const project = projectOf(uri);
        const anchors = state.get(key);
        if (!project || !list(anchors, isBookmarkAnchor)) continue;
        await project.ready;
        for (const a of anchors) if (!project.rows.has(a.id)) project.put(uri.fsPath, a.id, { ...a, type: a.type ?? 'bookmark', preview: a.preview.slice(0, 80) });
        await project.flush();
        if (anchors.every(a => project.rows.get(a.id)?.source === uri.fsPath && project.rows.get(a.id)?.filename)) await state.update(key, undefined);
        else log.appendLine('Legacy annotations retained because an ID is already in use for another file.');
      }
    }
  }
  const initialized = migrate().catch(e => log.appendLine(String(e)));
  function* workspaceAnchors() {
    for (const project of projects.values()) for (const { source, anchor } of project.rows.values()) {
      if (!anchor) continue;
      const uri = vscode.Uri.file(source);
      if ((vscode.workspace.getWorkspaceFolder(uri) || files.has(source)) && projectOf(uri) === project) {
        const projected = anchor.suggestion && files.get(source)?.anchors.find(a => a.id === anchor.id);
        yield { source, uri, anchor: projected || anchor };
      }
    }
  }
  const api: AnnotationViewApi = {
    files: () => annotationFiles(workspaceAnchors()),
    async projectFile(file, size) {
      const open = files.has(file.uri.fsPath);
      if (open || size > MAX_BYTES || !file.anchors.some(pendingSuggestion)) return file;
      const project = projectOf(file.uri);
      if (!project || !await scopedTarget(file.uri, vscode.Uri.file(project.root))) return file;
      const loaded = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === file.uri.toString());
      const source = loaded?.getText() ?? await vscode.workspace.decode(await vscode.workspace.fs.readFile(file.uri), { uri: file.uri });
      return { ...file, anchors: file.anchors.map(anchor => projectSuggestion(source, anchor, bind)) };
    },
    async open(uri, id, action) {
      const row = projectOf(uri)?.rows.get(id);
      if (row?.source !== uri.fsPath || !row.anchor) return;
      if (row.anchor.suggestion && !pendingSuggestion(row.anchor)) {
        const document = await vscode.workspace.openTextDocument(uri);
        const suggestion = row.anchor.suggestion;
        const text = document.getText();
        const range = locateSuggestion(text, bind(text, suggestion));
        const selection = range && new vscode.Range(document.positionAt(range.from), document.positionAt(range.to));
        await vscode.window.showTextDocument(document, { selection });
        return;
      }
      const message: HostMessage = action === 'jump' ? { type: 'bookmarkJump', id } : { type: 'annotationEdit', id, action };
      pending.set(uri.fsPath, message);
      try { await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE); }
      catch (error) {
        if (pending.get(uri.fsPath) === message) pending.delete(uri.fsPath);
        throw error;
      }
      const file = files.get(uri.fsPath);
      const view = file && [...file.views].find(v => v.ready && v.active());
      if (file && view && pending.get(uri.fsPath) === message) {
        pending.delete(uri.fsPath);
        file.target = id;
        update(file);
        view.post(message);
      }
    },
    async remove(uri, id) {
      const project = projectOf(uri);
      if (!project) return;
      await project.refresh();
      const row = project.rows.get(id);
      if (row?.source !== uri.fsPath || !row.anchor || row.anchor.suggestion) return;
      const { source, anchor, meta } = row;
      project.put(source, id);
      await project.flush();
      if (project.rows.has(id)) return;
      if (await vscode.window.showInformationMessage('Annotation removed', 'Undo') !== 'Undo') return;
      await project.refresh();
      if (project.rows.has(id)) return;
      project.put(source, id, anchor, true, meta);
      await project.flush();
    },
    async reviewSuggestion(uri, id, action) {
      const project = projectOf(uri);
      if (!project || !await scopedTarget(uri, vscode.Uri.file(project.root))) return;
      const document = await vscode.workspace.openTextDocument(uri);
      await review.command(document, project, id, action);
    },
    async sidecar(uri, id) {
      const project = projectOf(uri);
      if (project?.rows.get(id)?.dirty) await project.flush();
      await project?.refresh();
      const row = project?.rows.get(id);
      if (row?.source === uri.fsPath && row.filename) return vscode.Uri.file(row.filename);
    },
    async setStatus(uri, id, status) {
      const project = projectOf(uri);
      const a = project?.rows.get(id)?.anchor;
      if (a && annotationCanResolve(a.type)) project?.put(uri.fsPath, id, { ...a, status });
    },
    showResolved(value) {
      show = value;
      for (const { views } of files.values()) for (const view of views) if (view.ready) view.post({ type: 'annotationShowResolved', show });
    },
    async refresh() {
      await initialized;
      await discover();
      for (const project of projects.values()) {
        await project.refresh();
        for (const [id, row] of project.rows) {
          try { await fs.stat(row.source); }
          catch (e) { if (missing(e) && !row.anchor?.suggestion) project.put(row.source, id); }
        }
        await project.flush();
      }
    },
  };
  sidebar = setupAnnotationsView(context, api, () => initialized);
  const openReportLink = setupAnnotationCommands(context, api, async () => { await initialized; await discover(); }, projectFor, log);
  context.subscriptions.push(log, vscode.workspace.onDidChangeWorkspaceFolders(() => { void discover().then(notify, e => log.appendLine(String(e))); }),
    vscode.workspace.onDidDeleteFiles(() => sidebar?.changed()), { dispose: () => projects.forEach(project => project.dispose()) });
  const updates = new Map<FileViews, ReturnType<typeof setTimeout>>();
  const listener = vscode.workspace.onDidChangeTextDocument?.(event => {
    const file = files.get(event.document.uri.fsPath);
    if (!file?.anchors.some(a => a.suggestion) || !event.contentChanges.length) return;
    clearTimeout(updates.get(file));
    updates.set(file, setTimeout(() => {
      updates.delete(file);
      if (files.get(file.uri.fsPath) !== file || file.projectedVersion === file.document.version) return;
      update(file);
      sidebar?.changed();
    }, 75));
  });
  if (listener) context.subscriptions.push(listener, { dispose: () => updates.forEach(timer => clearTimeout(timer)) });
  const attach = (document: vscode.TextDocument, post: View['post'], active: View['active']) => {
    const { uri } = document;
    const source = uri.fsPath;
    const project = projectOf(uri);
    const file = files.get(source) ?? { uri, document, project, anchors: [], revision: 0, views: new Set<View>() } as FileViews;
    files.set(source, file);
    const view: View = { post, active, ready: false };
    file.views.add(view);
    let closed = false, picking = false;
    let removed: (Row & { until: number }) | undefined;
    const ready = Promise.all([initialized, project?.ready]).catch(e => log.appendLine(String(e)));
    return {
      async start() {
        await ready;
        if (closed) return;
        const command = pending.get(source);
        if (command && 'id' in command) file.target = command.id;
        update(file);
        view.ready = true;
        send(file, view);
        if (show) post({ type: 'annotationShowResolved', show });
        if (command && pending.get(source) === command) { pending.delete(source); post(command); }
      },
      documentAccepted() { if (view.ready && file.anchors.length) post({ type: 'bookmarkDocumentVersion', version: document.version }); },
      dispose() {
        closed = true;
        view.ready = false;
        file.views.delete(view);
        if (!file.views.size) { files.delete(source); void file.project?.flush().catch(() => {}); }
      },
      async command(action: Action) {
        if (!view.ready || !active()) return;
        if (action === 'clear') {
          for (const a of anchorsOf(file.project, source)) if (!a.suggestion) file.project?.put(source, a.id, undefined, false);
          notify();
        }
        else post({ type: 'bookmarkCommand', action });
      },
      async receive(m: BookmarkMessage) {
        const project = file.project;
        if (!view.ready || !project) return;
        const { anchors } = file;
        switch (m.type) {
          case 'suggestionSave':
          case 'suggestionAction':
          case 'suggestionApplyAll':
            await review.receive(document, project, m, () => !closed && (m.type === 'suggestionApplyAll' ||
              (m.type === 'suggestionAction' && m.action === 'undo') || file.revision === m.revision), post);
            return;
          case 'annotationPut':
          case 'bookmarkPut': {
            const exists = anchors.some(a => a.id === m.anchor.id);
            if ((!exists && anchors.length >= MAX_BOOKMARKS) || (m.type === 'annotationPut' ? m.revision !== file.revision : exists)) return send(file, view);
            const a = m.anchor;
            if (a.suggestion || anchors.some(old => old.id === a.id && old.suggestion) || project.rows.get(a.id)?.anchor?.suggestion) return;
            if (Buffer.byteLength(JSON.stringify(a)) > MAX_BYTES / 2) { send(file, view); return; }
            // Creation and reply authors come from the host, never from a webview edit.
            const restore = m.type === 'bookmarkPut' && removed?.anchor?.id === a.id && removed.until > Date.now() ? removed : undefined;
            const old = anchors.find(old => old.id === a.id) ?? restore?.anchor;
            project.put(source, a.id, { ...a, type: a.type ?? 'bookmark', replies: old?.replies, status: annotationCanResolve(a.type) ? a.status ?? 'open' : undefined, name: a.name?.trim() || undefined, preview: a.preview.slice(0, 80) }, true, restore?.meta);
            break;
          }
          case 'annotationReply': {
            const by = await project.author(source);
            const a = project.rows.get(m.id)?.anchor;
            if (a?.type !== 'comment' || (a.replies?.length ?? 0) >= 256) return;
            const next = { ...a, replies: [...a.replies ?? [], { author: by, date: new Date().toISOString(), text: m.text.trim() }] };
            if (Buffer.byteLength(JSON.stringify(next)) > MAX_BYTES / 2) { send(file, view); return; }
            project.put(source, a.id, next);
            break;
          }
          case 'bookmarkRemove': {
            const row = project.rows.get(m.id);
            if (row?.anchor?.suggestion) return;
            removed = row?.source === source ? { ...row, until: Date.now() + 5500 } : undefined;
            project.put(source, m.id);
            break;
          }
          case 'bookmarkRelocate': {
            if (m.revision !== file.revision || m.documentVersion !== document.version || m.anchors.some(a => !anchors.some(old => old.id === a.id))) return;
            for (const a of anchors) {
              if (a.suggestion) continue;
              const next = m.anchors.find(n => n.id === a.id);
              project.put(source, a.id, next ? { ...next, type: a.type, name: a.name, note: a.note, replies: a.replies, status: a.status } : { ...a, detached: true }, false);
            }
            notify();
            break;
          }
          case 'bookmarkItems': {
            if (picking || !active()) return;
            const picks = bookmarkPicks(m.items.filter(i => anchors.some(a => a.id === i.id)));
            if (!picks.length) { vscode.window.setStatusBarMessage('No annotations in this file', 2000); return; }
            picking = true;
            try {
              const choice = await vscode.window.showQuickPick(picks, { placeHolder: 'Jump to an annotation', matchOnDescription: true });
              if (choice && view.ready && file.anchors.some(a => a.id === choice.id)) post({ type: 'bookmarkJump', id: choice.id });
            } finally { picking = false; }
          }
        }
      },
    };
  };
  return Object.assign(attach, { openReportLink });
}
