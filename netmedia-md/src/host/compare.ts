// Route native Markdown Git diffs, and own the read-only rendered comparison.
import * as vscode from 'vscode';
import { MAX_BYTES, VIEW_TYPE, type HostMessage } from '../protocol';
import { html } from './html';
import { remoteImagesAllowed } from './trust';
import { webviewMessage } from './webviewMessage';
import type { OpenLink } from './links';
import { applyReadingMessage } from './viewPrefs';
import { gitChangesOpenIn, readViewSettings, rememberGitComparison, setUserViewPreference } from './settings';
import { gitApi, gitFile, currentBlame, blame, validCommit } from './changesGit';
import { openTrackedDocument } from './changes';

const markdownName = /\.(md|markdown)$/i;
const scrollPreference = 'mdEditor.compare.syncScroll';

function markdownDiff(tab?: vscode.Tab): vscode.TabInputTextDiff | undefined {
  const input = tab?.input;
  if (input instanceof vscode.TabInputTextDiff && [input.original, input.modified].some((uri) => markdownName.test(uri.path))) return input;
}

const activeTab = () => vscode.window.tabGroups.activeTabGroup.activeTab;
const automaticallyOpened = new WeakSet<vscode.Tab>();
const sourceRequests = new Map<string, symbol>();
const pairKey = (input: vscode.TabInputTextDiff) => JSON.stringify([input.original.toString(), input.modified.toString()]);

async function showSourceDiff(input: vscode.TabInputTextDiff, label: string | undefined, column?: vscode.ViewColumn) {
  const key = pairKey(input), request = Symbol();
  sourceRequests.set(key, request);
  try {
    await vscode.commands.executeCommand('vscode.diff', input.original, input.modified, label, {
      viewColumn: column, override: 'default',
    });
  } finally {
    setTimeout(() => { if (sourceRequests.get(key) === request) sourceRequests.delete(key); }, 1000);
  }
}

const isGit = (input: vscode.TabInputTextDiff) => input.original.scheme === 'git' || input.modified.scheme === 'git';
/** The staged copy of a file: SCM's Staged Changes compares it with HEAD. */
function isIndex(uri: vscode.Uri) {
  try { return uri.scheme === 'git' && JSON.parse(uri.query).ref === ''; } catch { return false; }
}
/** The working file that can show this Git change inline; undefined for two historical revisions. */
function documentFor({ original, modified }: vscode.TabInputTextDiff): vscode.Uri | undefined {
  if (original.scheme !== 'git' || !markdownName.test(modified.path)) return;
  return modified.scheme === 'file' ? modified : isIndex(modified) ? vscode.Uri.file(modified.fsPath) : undefined;
}
/** The single view shows the working file, so say when that is more than what is staged. */
async function explainUnstaged(input: vscode.TabInputTextDiff, uri: vscode.Uri, label: string, column: vscode.ViewColumn) {
  const state: object | undefined = gitFile(await gitApi(uri), uri)?.repo.state;
  const changes = state && 'workingTreeChanges' in state && Array.isArray(state.workingTreeChanges) ? state.workingTreeChanges : [];
  if (!changes.some((change: { uri?: vscode.Uri }) => change.uri?.fsPath === uri.fsPath)) return;
  const choice = await vscode.window.showInformationMessage('This file also has unstaged changes. The single view shows both.', 'Show Staged Only');
  if (choice) await openRenderedDiff(input.original, input.modified, label, column);
}
const tabOpen = (tab: vscode.Tab) => vscode.window.tabGroups.all.some(g => g.tabs.includes(tab));

export function gitComparisonBase(original: vscode.Uri, uri: vscode.Uri, state: object): { source: 'head' | 'staged' | 'commit'; commit?: string } {
  let ref: unknown;
  try { ref = JSON.parse(original.query)?.ref; } catch { /* Not a Git index reference. */ }
  const staged = ref === '' || ref === '~' && 'indexChanges' in state && Array.isArray(state.indexChanges) &&
    state.indexChanges.some((change: { uri?: vscode.Uri }) => change.uri?.fsPath === uri.fsPath);
  const head = 'HEAD' in state && typeof state.HEAD === 'object' && state.HEAD && 'commit' in state.HEAD ? state.HEAD.commit : undefined;
  const commit = typeof ref === 'string' && validCommit(ref) && ref !== head ? ref : undefined;
  const source = commit ? 'commit' : staged ? 'staged' : 'head';
  return { source, commit };
}
async function openDocument(input: vscode.TabInputTextDiff, tab: vscode.Tab, column: vscode.ViewColumn, current: () => boolean) {
  const uri = documentFor(input);
  if (!uri) return false;
  const pinned = tab.isPinned;
  if (!await openTrackedDocument(uri, input.original, column, tab.isPreview && !pinned, current)) return false;
  const opened = activeTab()?.input;
  if (pinned && opened instanceof vscode.TabInputCustom && opened.viewType === VIEW_TYPE && opened.uri.toString() === uri.toString()) {
    await vscode.commands.executeCommand('workbench.action.pinEditor');
  }
  if (tabOpen(tab)) await vscode.window.tabGroups.close(tab);
  if (isIndex(input.modified)) void explainUnstaged(input, uri, tab.label, column).catch(() => { /* Only a hint. */ });
  return true;
}

/** Explicit side-by-side requests bypass automatic Git routing, regardless of preference. */
export async function openRenderedDiff(original: vscode.Uri, modified: vscode.Uri, label?: string, column?: vscode.ViewColumn) {
  await showSourceDiff(new vscode.TabInputTextDiff(original, modified), label, column);
  const tab = activeTab();
  const input = markdownDiff(tab);
  if (input && pairKey(input) === pairKey(new vscode.TabInputTextDiff(original, modified))) {
    if (tab) automaticallyOpened.add(tab);
    return await vscode.commands.executeCommand<boolean>('mdEditor.compare');
  }
  return false;
}

/** Switch from the active editable view, retaining a dirty document if necessary. */
export async function switchToRenderedComparison(original: vscode.Uri, uri: vscode.Uri, label: string, column?: vscode.ViewColumn) {
  const tab = activeTab();
  if (!(tab?.input instanceof vscode.TabInputCustom) || tab.input.viewType !== VIEW_TYPE || tab.input.uri.toString() !== uri.toString()) return;
  if (await openRenderedDiff(original, uri, label, column)) {
    if (tabOpen(tab) && !tab.isDirty) await vscode.window.tabGroups.close(tab);
    await rememberGitComparison('compare', uri);
  }
}

let activeCompareMessage: ((message: unknown) => Promise<void>) | undefined;
export async function simulateCompareMessage(message: unknown) {
  if (!activeCompareMessage) throw new Error('no active Word Compare');
  await activeCompareMessage(message);
}

export function registerComparison(context: vscode.ExtensionContext, openLink: OpenLink) {
  const handle = (tab = activeTab()) => {
    if (!tab?.isActive || automaticallyOpened.has(tab)) return;
    const input = markdownDiff(tab);
    if (!input || !isGit(input)) return;
    automaticallyOpened.add(tab);
    if (sourceRequests.has(pairKey(input))) return;
    const preference = gitChangesOpenIn(input.modified);
    if (preference === 'source') return;
    const route = async () => {
      if (preference === 'document' && await openDocument(input, tab, tab.group.viewColumn, () => activeTab() === tab && tabOpen(tab))) return;
      if (activeTab() === tab && tabOpen(tab)) await openComparison(context, openLink, tab, true);
    };
    void route().catch(() => { void vscode.window.showWarningMessage('netmedia.md could not open the Git change.'); });
  };
  const tabs = vscode.window.tabGroups.onDidChangeTabs(() => handle());
  const groups = vscode.window.tabGroups.onDidChangeTabGroups(() => handle());
  return vscode.Disposable.from(tabs, groups, vscode.commands.registerCommand('mdEditor.compare', () => openComparison(context, openLink, activeTab())));
}

async function openComparison(context: vscode.ExtensionContext, openLink: OpenLink, tab?: vscode.Tab, automatic = false) {
  const input = markdownDiff(tab);
  if (!tab || !input) {
    void vscode.window.showInformationMessage('Open a Markdown diff in VS Code, then choose Compare in netmedia.md.');
    return;
  }

  let original: vscode.TextDocument, modified: vscode.TextDocument;
  try {
    [original, modified] = await Promise.all([input.original, input.modified].map((uri) => vscode.workspace.openTextDocument(uri)));
  } catch {
    if (!automatic) void vscode.window.showErrorMessage('netmedia.md could not read both sides of this diff.');
    return;
  }

  if (automatic && (activeTab() !== tab || !tabOpen(tab))) return;
  const fileDirectory = (uri: vscode.Uri) => vscode.Uri.joinPath(uri, '..');
  const workingDir = modified.uri.scheme === 'file' ? fileDirectory(modified.uri) : undefined;
  const dirs = [original, modified].map(({ uri }) => uri.scheme === 'file' ? fileDirectory(uri) : workingDir);
  const panel = vscode.window.createWebviewPanel('mdEditor.compare', `Word Compare · ${tab.label}`, tab.group.viewColumn, {
    enableScripts: true, enableFindWidget: true, retainContextWhenHidden: true,
    localResourceRoots: [context.extensionUri, ...dirs.filter((dir): dir is vscode.Uri => !!dir)],
  });
  const base = (dir?: vscode.Uri) => dir ? panel.webview.asWebviewUri(dir).toString() : '';
  const send = (message: HostMessage) => { void panel.webview.postMessage(message); };
  let ready = false;
  let refresh: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let disposed = false;
  const publish = () => {
    const id = ++revision;
    const before = original.getText(), after = modified.getText();
    if (Buffer.byteLength(before) > MAX_BYTES || Buffer.byteLength(after) > MAX_BYTES) {
      send({ type: 'compareError', message: 'One revision exceeds the netmedia.md limit of 1 MB. Use the source diff.' });
    } else {
      const message: Extract<HostMessage, { type: 'compareDocument' }> = {
        type: 'compareDocument',
        original: before, modified: after, originalBase: base(dirs[0]), modifiedBase: base(dirs[1]),
        originalLabel: 'Original · read-only',
        modifiedLabel: modified.uri.scheme === 'file' ? 'Your file · working tree' : 'Revision · read-only',
        syncScroll: context.globalState.get(scrollPreference, true), canOpenDocument: !!documentFor(input),
        gitOnly: original.uri.scheme === 'git' && modified.uri.scheme === 'git',
        autoJump: vscode.workspace.getConfiguration('mdEditor', modified.uri).get('compare.autoJumpToFirstChange') !== false,
      };
      send(message);
      void (async () => {
        const fileUri = modified.uri.scheme === 'file' ? modified.uri : vscode.Uri.file(modified.uri.fsPath);
        const api = await gitApi(fileUri);
        const file = gitFile(api, fileUri);
        if (!file || input.original.scheme !== 'git' || disposed || id !== revision) return;
        const { source, commit } = gitComparisonBase(input.original, fileUri, file.repo.state);
        const gitRef = (uri: vscode.Uri): string | undefined => {
          try {
            const ref: unknown = JSON.parse(uri.query)?.ref;
            return typeof ref === 'string' && /^[0-9a-f]{4,64}(?:~[1-9][0-9]*)?$/.test(ref) ? ref : undefined;
          } catch { return undefined; }
        };
        const originalRef = gitRef(input.original);
        const ref = originalRef ?? commit ?? file.repo.state.HEAD?.commit;
        let label = source === 'staged' ? 'Staged' : [source === 'head' && (!originalRef || originalRef === file.repo.state.HEAD?.commit) ? 'HEAD' : 'Commit', ref?.slice(0, 7)].filter(Boolean).join(' · ');
        if (source !== 'staged' && ref) {
          // VS Code Git exposes commit metadata alongside its revision text API.
          const repo = file.repo as typeof file.repo & { getCommit?(ref: string): Promise<{ commitDate?: Date; authorDate?: Date; hash?: string }> };
          try {
            const metadata = await repo.getCommit?.(ref);
            if (metadata?.hash && originalRef?.includes('~')) label = 'Commit · ' + metadata.hash.slice(0, 7);
            const date = metadata?.commitDate ?? metadata?.authorDate;
            if (date) {
              const days = Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000));
              label += ' · ' + (days === 0 ? 'today' : days === 1 ? 'yesterday' : days + ' days ago');
            }
          } catch { /* Missing commit date does not prevent rendering. */ }
        }
        if (disposed || id !== revision) return;
        message.originalLabel = label + ' · read-only';
        message.modifiedLabel = modified.uri.scheme === 'file' ? 'Your file · working tree'
          : gitRef(input.modified) ? 'Commit · ' + gitRef(input.modified)!.slice(0, 7) + ' · read-only' : 'Staged · read-only';
        send(message);
        if (modified.uri.scheme !== 'file') return;
        const added = await currentBlame(file, after);
        if (!added || disposed || id !== revision) return;
        const authors = await blame(file, added, before, source === 'staged' ? undefined : ref, () => !disposed && id === revision);
        if (authors && !disposed && id === revision) send({ ...message, authors });
      })().catch(() => { /* Git metadata is optional. */ });
    }
  };

  let openingDocument = false;
  const handleMessage = async (message: unknown) => {
    if (!webviewMessage(message)) return;
    if (message.type === 'ready') {
      ready = true;
      send({ type: 'settings', settings: readViewSettings() });
      publish();
    } else if (message.type === 'setPageWidth') {
      void setUserViewPreference('pageWidth', message.width);
    } else if (message.type === 'textSize' || message.type === 'setReadingPref') {
      await applyReadingMessage(message);
    } else if (message.type === 'compareScroll' && typeof message.enabled === 'boolean') {
      void context.globalState.update(scrollPreference, message.enabled);
    } else if (message.type === 'compareSource') {
      void showSourceDiff(input, tab.label, panel.viewColumn);
    } else if (message.type === 'compareOpenDocument') {
      if (openingDocument || !panel.active || !documentFor(input)) return;
      openingDocument = true;
      try {
        if (await openDocument(input, tab, panel.viewColumn ?? tab.group.viewColumn, () => panel.active)) {
          panel.dispose();
          await rememberGitComparison('document', input.modified);
        } else if (panel.active) {
          void vscode.window.showInformationMessage('The working-tree document could not be opened with Git changes.');
        }
      } finally { openingDocument = false; }
    } else if (message.type === 'copyText' && panel.active) {
      await vscode.env.clipboard.writeText(message.text);
    } else if (message.type === 'changesOpenCommit' && panel.active) {
      const uri = modified.uri.scheme === 'file' ? modified.uri : vscode.Uri.file(modified.uri.fsPath);
      const api = await gitApi(uri);
      if (api && gitFile(api, uri)) await openRenderedDiff(api.toGitUri(uri, message.commit + '~1'),
        api.toGitUri(uri, message.commit), undefined, panel.viewColumn);
    } else if (message.type === 'compareOpenLink' && typeof message.href === 'string') {
      const isOriginal = message.side === 'original';
      await openLink(message.href, (isOriginal ? original : modified).uri, dirs[isOriginal ? 0 : 1]);
    }
  };
  const listener = panel.webview.onDidReceiveMessage((message: unknown) => {
    void handleMessage(message).catch(() => { void vscode.window.showWarningMessage('netmedia.md could not complete that comparison action.'); });
  });
  const testHandler = async (message: unknown) => { if (panel.active) await handleMessage(message); };
  const testState = panel.onDidChangeViewState(() => {
    if (context.extensionMode !== vscode.ExtensionMode.Test) return;
    if (panel.active) activeCompareMessage = testHandler;
    else if (activeCompareMessage === testHandler) activeCompareMessage = undefined;
  });
  if (context.extensionMode === vscode.ExtensionMode.Test && panel.active) activeCompareMessage = testHandler;
  const documentChanges = vscode.workspace.onDidChangeTextDocument(({ document, contentChanges }) => {
    if (!ready || !contentChanges.length || (document !== original && document !== modified)) return;
    clearTimeout(refresh);
    refresh = setTimeout(publish, 150);
  });
  const settingsChanges = vscode.workspace.onDidChangeConfiguration((event) => {
    if (ready && event.affectsConfiguration('mdEditor')) {
      send({ type: 'settings', settings: readViewSettings() });
    }
  });
  panel.onDidDispose(() => {
    disposed = true;
    clearTimeout(refresh);
    listener.dispose();
    testState.dispose();
    if (activeCompareMessage === testHandler) activeCompareMessage = undefined;
    documentChanges.dispose();
    settingsChanges.dispose();
  });
  panel.webview.html = html(panel.webview, context.extensionUri, 'compare', remoteImagesAllowed(modified?.uri));
  return true;
}
