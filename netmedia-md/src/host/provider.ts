// CustomTextEditorProvider: one Entry per open Word view. The TextDocument is the single source of truth; the webview
// is told about every change it did not cause (echo guard: externalVersion / applying) and its edits are diff-applied.
import * as vscode from 'vscode';
import { markExplicitText } from './explicitText';
import { DiskMerge, diskComparison, replaceText } from './diskMerge';
import { MAX_BYTES, VIEW_TYPE, isDiskChangeResponse, isResolveMerge, type HostMessage, type PageAction, type WebviewMessage } from '../protocol';
import { backlinks } from './backlinks';
import { html } from './html';
import { rememberDraft } from './drafts';
import { remoteImagesAllowed } from './trust';
import { webviewMessage } from './webviewMessage';
import { openDiagramTab } from './diagramTab';
import { imageAction, listImages, saveImage } from './images';
import { listLinkTargets, listPages, type OpenLink } from './links';
import { checkLinks, linkInfo } from './linkInfo';
import { copyHeadingLink } from './headingLink';
import { copyDocPath, relativePathFor } from './docPath';
import { copyClaudeReference } from './claudeRef';
import { exportPdf } from './pageExport';
import { savePageExport } from './saveExport';
import { listTemplates, readTemplate } from './templates';
import { key } from './workspace';
import { readViewSettings, setUserViewPreference } from './settings';
import { applyReadingMessage } from './viewPrefs';
import { WishlistController, WISHLIST_SETTING } from './wishlist';
import { ghostSourceHash } from '../shared/ghostSource';
import { ghostNotes } from './ghostNotes';
import { readingPositions } from './readingPositions';
import { createBookmarks, isBookmarkMessage } from './bookmarks';
import { changesFor, isReviewUpdate } from './changes';

interface Entry {
  document: vscode.TextDocument;
  panel: vscode.WebviewPanel;
  posted?: HostMessage[];
  /** Document version of the latest change NOT caused by this webview. Edits based on older versions are rejected. */
  externalVersion: number;
  /** True while this webview's own edit is being applied (its change event must not count as external). */
  applying: boolean;
  writes: Promise<void>;
  sourceLine?: number;
  ready?: boolean;
  fitAvailableWidth?: boolean;
  pendingReveal?: number;
  pendingGhostSelection?: Extract<HostMessage, { type: 'revealGhostSelection' }>;
  pendingWishlist?: boolean;
  positions: ReturnType<typeof readingPositions>;
  bookmarks: ReturnType<ReturnType<typeof createBookmarks>>;
  ghost: ReturnType<typeof ghostNotes>;
  compareDisk: (disk: string) => Promise<void>;
  handle: (m: WebviewMessage) => Promise<void>;
}

const entries = new Set<Entry>();
let activeEntry: Entry | undefined;
const diskStates = new WeakMap<vscode.TextDocument, DiskMerge>();
const norm = (s: string) => s.replace(/\r\n/g, '\n');
/** Every open Word view of `uri`, oldest first (test API). */
export const entriesFor = (uri: vscode.Uri) => [...entries].filter((x) => key(x.document.uri) === key(uri));

/** True when the focused editor is a Word view. */
export const wordViewActive = () => !!activeEntry?.panel.active;

/** A page action from a VS Code command, for the focused Word view. */
export function postPageAction(action: PageAction | 'copyClaudeReference') {
  if (activeEntry?.panel.active) post(activeEntry, action === 'copyClaudeReference' ? { type: action } : { type: 'pageAction', action });
}

/** A reading preference changed: every open Word view restyles live. */
export function broadcastSettings() {
  const settings = readViewSettings();
  for (const en of entries) if (en.ready) post(en, { type: 'settings', settings });
}

const splitEditorsOpen = () => vscode.window.tabGroups.all.filter((group) => group.activeTab).length > 1;
function sendPaneLayout(en: Entry, fitAvailableWidth: boolean) {
  if (en.fitAvailableWidth === fitAvailableWidth) return;
  en.fitAvailableWidth = fitAvailableWidth;
  post(en, { type: 'paneLayout', fitAvailableWidth });
}

export function broadcastPaneLayout() {
  const fitAvailableWidth = splitEditorsOpen();
  for (const en of entries) if (en.ready) sendPaneLayout(en, fitAvailableWidth);
}

/** Reveal a live source range without switching away from the Word view. */
export function revealGhostSelection(uri: unknown, version: unknown, from: unknown, to: unknown): boolean {
  if (!(uri instanceof vscode.Uri) || typeof from !== 'number' || typeof to !== 'number' ||
      !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 || from >= to) return false;
  const en = entriesFor(uri).find(entry => entry.panel.active) ?? entriesFor(uri).find(entry => entry.panel.visible);
  if (!en || en.document.version !== version) return false;
  const source = en.document.getText();
  if (to > source.length) return false;
  const message: Extract<HostMessage, { type: 'revealGhostSelection' }> = {
    type: 'revealGhostSelection', from, to, hash: ghostSourceHash(source), line: en.document.positionAt(from).line,
  };
  if (en.ready) post(en, message);
  else en.pendingGhostSelection = message;
  return true;
}

function resync(en: Entry) {
  post(en, { type: 'update', markdown: en.document.getText(), version: en.document.version });
}
function post(en: Entry, m: HostMessage) {
  if (!entries.has(en)) return;
  en.posted?.push(m);
  // async replies (backlinks, link info…) can land after the tab closed: a disposed webview is not an error
  en.panel.webview.postMessage(m).then(undefined, () => {});
}
const documentWrites = new WeakMap<vscode.TextDocument, Promise<void>>();
function queueWrite(doc: vscode.TextDocument, run: () => Promise<void>) {
  const job = (documentWrites.get(doc) ?? Promise.resolve()).then(run);
  documentWrites.set(doc, job.catch(() => {}));
  return job;
}
function enqueue(en: Entry, message: WebviewMessage, docDir: vscode.Uri, wishlist: WishlistController): Promise<void> {
  if (message.type !== 'edit' && message.type !== 'resolveMerge' && message.type !== 'respondToDiskChange' && message.type !== 'saveDocument' && message.type !== 'showSource' && message.type !== 'addGhostNote' &&
      message.type !== 'updateGhostNote' && message.type !== 'actOnGhostNote') return handle(en, message, docDir, wishlist);
  const job = queueWrite(en.document, () => handle(en, message, docDir, wishlist));
  en.writes = job.catch(() => {});
  return job;
}

function revealSourceLine(editor: vscode.TextEditor, line: number) {
  const row = Math.max(0, Math.min(Math.floor(line) || 0, editor.document.lineCount - 1));
  editor.revealRange(new vscode.Range(row, 0, row, 0), vscode.TextEditorRevealType.AtTop);
}

export async function showSource() {
  const en = activeEntry?.panel.active ? activeEntry : undefined;
  await en?.writes;
  const doc = en?.document ?? vscode.window.activeTextEditor?.document ?? activeEntry?.document;
  if (!doc) return;
  await openSourceEditor(doc, en?.sourceLine);
}

async function openSourceEditor(document: vscode.TextDocument, line?: number) {
  markExplicitText(document.uri);
  const editor = await vscode.window.showTextDocument(document, { viewColumn: vscode.ViewColumn.Beside, preserveFocus: true });
  if (typeof line === 'number') revealSourceLine(editor, line);
}
/** Return from the native source to the netmedia.md editor at the same part of the document. */
export async function showWordAtSource(source: vscode.TextEditor) {
  await showWordAtLine(source.document.uri, source.viewColumn, source.visibleRanges[0]?.start.line ?? source.selection.active.line);
}

/** Show the netmedia.md view of `uri` (reuse an open one, else open in `viewColumn`), scrolled to `line` when given. */
export async function showWordAtLine(
  uri: vscode.Uri, viewColumn: vscode.ViewColumn | undefined, line?: number,
  opts: { sameGroup?: boolean; preserveFocus?: boolean; preview?: boolean } = {},
) {
  const find = () => {
    // sameGroup (always-open): only a Word view in the originating group counts; toggleView reuses any view.
    const views = entriesFor(uri).filter((view) => !opts.sameGroup || view.panel.viewColumn === viewColumn);
    return views.find((view) => view.panel.visible) ?? views[0];
  };
  let en = find();
  if (en) en.panel.reveal(en.panel.viewColumn, opts.preserveFocus);
  else {
    await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE, opts.sameGroup ? { viewColumn, preserveFocus: opts.preserveFocus, preview: opts.preview } : viewColumn);
    en = find();
  }
  if (!en || line === undefined) return;
  if (en.ready) post(en, { type: 'revealSourceLine', line });
  else en.pendingReveal = line;
}
/** External document changes → `update` to every Word view of that document, except its own edit being applied. */
export function onDocumentChange(e: vscode.TextDocumentChangeEvent) {
  const state = diskStates.get(e.document);
  for (const en of entries) {
    if (e.document !== en.document || e.contentChanges.length === 0) continue;
    if (en.applying) continue; // this webview's own edit
    en.externalVersion = e.document.version;
    const markdown = e.document.getText();
    const diskMerge = state?.editing ? true : undefined;
    const external = !diskMerge && e.reason === undefined && !isReviewUpdate(e.document, markdown) ? true : undefined;
    post(en, { type: 'update', markdown, version: e.document.version, external, diskMerge });
  }
  state?.changed(e.contentChanges);
}

export class WordViewProvider implements vscode.CustomTextEditorProvider {
  private readonly wishlist: WishlistController;
  private readonly positions: ReturnType<typeof readingPositions>;
  private readonly attachBookmarks: ReturnType<typeof createBookmarks>;
  private readonly compareDisk: ReturnType<typeof diskComparison>;

  constructor(private readonly context: vscode.ExtensionContext, private readonly openLink: OpenLink) {
    this.positions = readingPositions(context.workspaceState);
    this.attachBookmarks = createBookmarks(context);
    this.compareDisk = diskComparison(context);
    this.wishlist = new WishlistController(context, (message) => {
      for (const en of entries) if (en.ready) post(en, message);
    });
  }
  bookmarkCommand(action: Parameters<Entry['bookmarks']['command']>[0]) {
    return activeEntry?.bookmarks.command(action);
  }
  async openWishlist(): Promise<void> {
    if (!vscode.workspace.isTrusted || vscode.env.remoteName) {
      void vscode.window.showInformationMessage('Wishlist is available in trusted local VS Code windows.');
      return;
    }
    if (!this.wishlist.message().enabled) {
      await vscode.commands.executeCommand('workbench.action.openSettings', `@id:${WISHLIST_SETTING}`);
      return;
    }
    if (!activeEntry?.panel.active) {
      void vscode.window.showInformationMessage('Open a file in Visual Markdown to use Wishlist.');
      return;
    }
    if (activeEntry.ready) post(activeEntry, { type: 'openWishlist' });
    else activeEntry.pendingWishlist = true;
  }
  async resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): Promise<void> {
    const webview = panel.webview;
    const docDir = vscode.Uri.joinPath(document.uri, '..');
    webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
        ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri),
        docDir,
      ],
    };
    if (Buffer.byteLength(document.getText()) > MAX_BYTES) {
      webview.html = `<!doctype html><html><body style="font-family:sans-serif;padding:2em">This file is larger than 1 MB, so the netmedia.md editor is disabled. Use "Open as Text".</body></html>`;
      void vscode.window.showInformationMessage('File is too large for the netmedia.md editor.', 'Open as Text').then((a) => {
        if (a) void vscode.commands.executeCommand('vscode.openWith', document.uri, 'default');
      });
      return;
    }
    const ghost = ghostNotes(document, panel, (message) => post(en, message));
    const bookmarks = this.attachBookmarks(document, message => post(en, message), () => panel.active);
    const en: Entry = { document, panel, ghost, bookmarks, posted: this.context.extensionMode === vscode.ExtensionMode.Test ? [] : undefined, externalVersion: document.version, applying: false, writes: Promise.resolve(), positions: this.positions,
      compareDisk: disk => this.compareDisk(document, disk, panel.viewColumn),
      handle: m => m.type === 'openLink' ? en.writes.then(() => this.openLink(m.href, document.uri, docDir)) : enqueue(en, m, docDir, this.wishlist) };
    entries.add(en);
    if (!document.isUntitled && !diskStates.has(document)) {
      diskStates.set(document, new DiskMerge(document, this.context.workspaceState, job => queueWrite(document, job), message => {
        for (const view of entriesFor(document.uri)) if (view.ready) post(view, message);
      }));
    }
    const activated = () => { if (panel.active) activeEntry = en; };
    activated();
    panel.onDidChangeViewState(activated);
    panel.onDidDispose(() => {
      bookmarks.dispose();
      entries.delete(en);
      if (!entriesFor(document.uri).length) {
        diskStates.get(document)?.dispose();
        diskStates.delete(document);
      }
      if (activeEntry === en) activeEntry = undefined;
    });
    webview.onDidReceiveMessage((m: unknown) => {
      if (isResolveMerge(m) || isDiskChangeResponse(m) || isBookmarkMessage(m) || webviewMessage(m)) void en.handle(m).catch(() => {
        void vscode.window.showWarningMessage('netmedia.md could not complete that action.');
      });
    });
    webview.html = html(webview, this.context.extensionUri, 'edit', remoteImagesAllowed(document.uri));
  }
}

async function handle(en: Entry, m: WebviewMessage, docDir: vscode.Uri, wishlist: WishlistController): Promise<void> {
  const { document } = en;
  if (isBookmarkMessage(m)) return en.bookmarks.receive(m);
  if (m.type.startsWith('changes')) return changesFor(document, en.panel, message => post(en, message)).handle(m);
  switch (m.type) {
    case 'ready': {
      let base = en.panel.webview.asWebviewUri(docDir).toString();
      if (!base.endsWith('/')) base += '/';
      post(en, { type: 'settings', settings: readViewSettings() });
      post(en, wishlist.message());
      const path = relativePathFor(document.uri);
      post(en, { type: 'docPath', segments: path?.segments ?? [], copyable: !!path?.relative });
      post(en, { type: 'resources', baseUri: base });
      en.fitAvailableWidth = undefined;
      sendPaneLayout(en, splitEditorsOpen());
      const readingPosition = en.pendingReveal === undefined ? en.positions.get(key(document.uri)) : undefined;
      post(en, { type: 'update', markdown: document.getText(), version: document.version, readingPosition });
      en.ready = true;
      en.bookmarks.start();
      diskStates.get(document)?.publish(message => post(en, message));
      changesFor(document, en.panel, message => post(en, message)).configure();
      if (en.pendingWishlist) {
        en.pendingWishlist = false;
        post(en, { type: 'openWishlist' });
      }
      if (en.pendingReveal !== undefined) {
        post(en, { type: 'revealSourceLine', line: en.pendingReveal });
        en.pendingReveal = undefined;
      }
      if (en.pendingGhostSelection) {
        post(en, en.pendingGhostSelection);
        en.pendingGhostSelection = undefined;
      }
      void en.ghost.start().catch(() => undefined);
      return;
    }
    case 'recoverDraft':
      await rememberDraft(document.uri, m.markdown);
      if (m.requestId !== undefined) post(en, { type: 'draftStored', requestId: m.requestId });
      return;
    case 'saveDocument':
      if (document.isDirty && !await document.save()) void vscode.window.showWarningMessage('netmedia.md could not save the file.');
      return;
    case 'setPageWidth': return setUserViewPreference('pageWidth', m.width);
    case 'textSize': case 'setReadingPref': await applyReadingMessage(m); return;
    case 'setReadingMode': case 'setParagraphFocus':
      await setUserViewPreference(m.type === 'setReadingMode' ? 'readingMode' : 'paragraphFocus', m.enabled);
      return post(en, { type: 'settings', settings: readViewSettings() });
    case 'readingPosition':
      if (en.ready && !document.isUntitled) await en.positions.save(key(document.uri), m.position);
      return;
    case 'listWishes':
    case 'addWish':
    case 'openWish':
    case 'openWishlistFolder':
      if (en.panel.active) await wishlist.handle(m);
      return;
    case 'respondToDiskChange':
      return diskStates.get(document)?.respond(m, en.compareDisk,
        () => entries.has(en) && (m.action === 'compare' || m.baseVersion >= en.externalVersion));
    case 'resolveMerge': return diskStates.get(document)?.resolve(m);
    case 'edit': {
      const accepted = () => {
        if (m.revision !== undefined) post(en, { type: 'editAccepted', revision: m.revision });
        en.bookmarks.documentAccepted();
      };
      if (typeof m.baseVersion !== 'number' || m.baseVersion < en.externalVersion || m.baseVersion > document.version) {
        if (m.revision !== undefined) await rememberDraft(document.uri, m.markdown);
        return resync(en);
      }
      const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
      const next = norm(m.markdown).replace(/\n/g, eol);
      const old = document.getText();
      if (next === old) return accepted();
      en.applying = true;
      let ok = false;
      try { ok = await replaceText(document, old, next); }
      catch { /* Recover the draft below if the resource has become unavailable. */ }
      finally { en.applying = false; }
      if (!ok) {
        await rememberDraft(document.uri, m.markdown);
        resync(en);
      } else accepted();
      return;
    }
    case 'goToGhostSelection': return en.ghost.goToSelection();
    case 'addGhostNote':
    case 'updateGhostNote':
    case 'actOnGhostNote':
      return en.ghost.perform(m);
    case 'showSource': return openSourceEditor(document, m.line ?? en.sourceLine);
    case 'openDiagramTab':
      await en.writes;
      return openDiagramTab(document, m.index, m.text);
    case 'copyText':
      if (typeof m.text !== 'string') return;
      await vscode.env.clipboard.writeText(m.text);
      vscode.window.setStatusBarMessage('Code copied', 2000);
      return;
    case 'scroll': {
      if (typeof m.line !== 'number') return;
      en.sourceLine = m.line;
      if (!en.panel.active) return;
      for (const ed of vscode.window.visibleTextEditors) if (ed.document === document) revealSourceLine(ed, m.line);
      return;
    }
    case 'listLinkTargets':
      post(en, { type: 'linkTargets', requestId: m.requestId, targets: await listLinkTargets(document.uri, docDir) });
      return;
    case 'getLinkInfo':
      post(en, { type: 'linkInfo', requestId: m.requestId, info: await linkInfo(String(m.href ?? ''), document) });
      return;
    case 'checkLinks':
      post(en, { type: 'linksChecked', requestId: m.requestId, missing: await checkLinks(Array.isArray(m.hrefs) ? m.hrefs.map(String) : [], document) });
      return;
    case 'listBacklinks':
      post(en, { type: 'backlinks', requestId: m.requestId, links: await backlinks(document) });
      return;
    case 'listTemplates':
      post(en, { type: 'templates', requestId: m.requestId, templates: await listTemplates(document) });
      return;
    case 'readTemplate':
      post(en, { type: 'template', requestId: m.requestId, markdown: await readTemplate(String(m.path ?? ''), document) });
      return;
    case 'copyClaudeReference': await en.writes; post(en, { type: 'pathCopied', requestId: m.requestId, ...await copyClaudeReference(document, m, relativePathFor(document.uri)?.relative, text => vscode.env.clipboard.writeText(text)) }); return;
    case 'copyPath':
      post(en, { type: 'pathCopied', requestId: m.requestId, ...await copyDocPath(document.uri) });
      return;
    case 'copyHeadingLink': return copyHeadingLink(String(m.slug ?? ''), document);
    case 'exportPdf': return exportPdf(m.html, m.title, document, m.warnings);
    case 'savePageExport':
      if (m.kind !== 'docx' && m.kind !== 'googleDocs' && m.kind !== 'googleMarkdown') return;
      if (m.kind === 'googleMarkdown') await en.writes;
      return savePageExport(document, m.kind, m.nodes, m.warnings);
    case 'listPages':
      post(en, { type: 'pages', requestId: m.requestId, pages: await listPages(document.uri, docDir) });
      return;
    case 'listImages':
      post(en, { type: 'images', requestId: m.requestId, images: await listImages(docDir, en.panel.webview) });
      return;
    case 'imageAction': {
      const r = await imageAction(m.action, m.src, document, docDir);
      post(en, { type: 'imageResult', requestId: m.requestId, action: m.action, ...r });
      return;
    }
    case 'saveImage': {
      const rel = await saveImage(m, docDir).catch(() => undefined);
      post(en, { type: 'imageSaved', requestId: m.requestId, path: rel });
      return;
    }
  }
}
