// Per-panel track-changes and blame lifecycle: source selection, refreshes, commands and status.
import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import { MAX_BYTES, type ChangesSource, type ChangesSourceOption, type HostMessage, VIEW_TYPE, type LineAuthor, type WebviewMessage } from '../protocol';
import { blame, currentBlame, commits, discoverGitRepository, gitApi, gitFile, validCommit, type GitApi } from './changesGit';
import { gitComparisonBase, openRenderedDiff, switchToRenderedComparison } from './compare';
type Base = Extract<HostMessage, { type: 'changesBase' }>;
const enabledSetting = 'mdEditor.trackChanges.enabled';
const blameSetting = 'mdEditor.blame.enabled';
const sourceSetting = 'mdEditor.trackChanges.source';
const config = (document: vscode.TextDocument) => vscode.workspace.getConfiguration(undefined, document.uri);
const enabled = (document: vscode.TextDocument) => config(document).get(enabledSetting, true);
const panels = new Map<vscode.WebviewPanel, Changes>();
const savedSnapshots = new Map<string, string>();
let snapshotId = 0;
let status: vscode.StatusBarItem | undefined;
type GitBase = 'head' | 'staged' | 'commit';
const pending = new Map<string, { source: GitBase; commit?: string; expires: number }>();
const targetKey = (uri: vscode.Uri, column?: vscode.ViewColumn) => JSON.stringify([uri.toString(), column]);
/** Route an SCM change into a particular Word view without changing document or global track-changes settings. */
export async function openTrackedDocument(uri: vscode.Uri, original: vscode.Uri, column: vscode.ViewColumn, preview: boolean, current: () => boolean) {
  const api = await gitApi(uri);
  const file = gitFile(api, uri);
  if (!file || !current()) return false;
  const { source, commit } = gitComparisonBase(original, uri, file.repo.state);
  const key = targetKey(uri, column);
  const request = { source, commit, expires: Date.now() + 30_000 } as const;
  pending.set(key, request);
  try {
    await vscode.commands.executeCommand('vscode.openWith', uri, VIEW_TYPE, { viewColumn: column, preview });
    // Reused panels are already initialized; new panels consume the request on ready.
    const c = [...panels.values()].find(c => c.panel.viewColumn === column && c.panel.active && c.document.uri.toString() === uri.toString());
    if (c && pending.get(key) === request) { pending.delete(key); c.showGitChanges(source, commit); }
    return true;
  } catch { if (pending.get(key) === request) pending.delete(key); return false; }
  finally { setTimeout(() => { if (pending.get(key) === request) pending.delete(key); }, 30_000); }
}

const active = () => [...panels.values()].find(c => c.panel.active);
function updateStatus() {
  const c = active();
  const hasChanges = !!(c?.enabled && c.base && c.count?.total);
  void vscode.commands.executeCommand('setContext', 'mdEditor.hasChanges', hasChanges);
  void vscode.commands.executeCommand('setContext', 'mdEditor.changesEnabled', !!c?.enabled);
  if (!c?.enabled || !c.base || !c.count?.total) { status?.hide(); return; }
  status ??= vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right);
  status.command = 'mdEditor.changes.pickSource';
  status.text = 'Changes ' + c.count.current + '/' + c.count.total + ' · vs ' + (c.base.source === 'head' ? 'HEAD' : c.base.label);
  status.show();
}

export function registerChanges(): vscode.Disposable {
  const toggle = async () => {
    const c = active();
    if (c) {
      if (c.forceEnabled) {
        c.forceEnabled = false;
        c.configure();
        if (!c.enabled) return;
      }
      const settings = config(c.document);
      const scope = settings.inspect<boolean>(enabledSetting);
      const target = scope?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.WorkspaceFolder
        : scope?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
      await settings.update(enabledSetting, !enabled(c.document), target);
    }
  };
  const subscriptions = [
    vscode.commands.registerCommand('mdEditor.changes.pickSource', () => active()?.pick()),
    vscode.commands.registerCommand('mdEditor.changes.previous', () => active()?.navigate(-1)),
    vscode.commands.registerCommand('mdEditor.changes.next', () => active()?.navigate(1)),
    vscode.commands.registerCommand('mdEditor.changes.sideBySide', () => active()?.compare()),
    vscode.commands.registerCommand('mdEditor.changes.toggle', toggle),
    vscode.commands.registerCommand('mdEditor.changes.hide', toggle),
    vscode.commands.registerCommand('mdEditor.changes.show', toggle),
    vscode.workspace.onDidChangeConfiguration(e => {
      for (const c of panels.values()) {
        if (e.affectsConfiguration(enabledSetting, c.document.uri)) c.forceEnabled = false;
        if (e.affectsConfiguration(enabledSetting, c.document.uri) || e.affectsConfiguration(blameSetting, c.document.uri)) c.configure();
        if (e.affectsConfiguration(sourceSetting, c.document.uri)) c.resetSource();
        if (e.affectsConfiguration('git.enabled', c.document.uri)) c.retryDiscovery();
      }
    }),
    vscode.workspace.onDidChangeTextDocument(e => {
      if (e.contentChanges.length) for (const c of panels.values()) if (c.document === e.document) c.scheduleEdit();
    }),
    vscode.workspace.onDidSaveTextDocument(doc => {
      for (const c of panels.values()) if (c.document === doc) void c.refresh();
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => { for (const c of panels.values()) c.retryDiscovery(); }),
    vscode.extensions.onDidChange(() => { for (const c of panels.values()) c.retryDiscovery(); }),
    vscode.workspace.registerTextDocumentContentProvider('md-saved', {
      provideTextDocumentContent: uri => savedSnapshots.get(uri.toString()),
    }),
  ];
  return vscode.Disposable.from(...subscriptions, { dispose: () => { status?.dispose(); status = undefined; savedSnapshots.clear(); pending.clear(); } });
}

/** Last actual webview report from the newest open view (test API). */
export function lastChangesStatus(uri: vscode.Uri) {
  return [...panels.values()].filter(c => c.document.uri.toString() === uri.toString()).at(-1)?.count;
}

export function changesFor(document: vscode.TextDocument, panel: vscode.WebviewPanel, post: (m: HostMessage) => void) {
  let c = panels.get(panel);
  if (!c) {
    c = new Changes(document, panel, post);
    panels.set(panel, c);
    panel.onDidDispose(() => { c?.dispose(); panels.delete(panel); updateStatus(); });
    panel.onDidChangeViewState(() => { updateStatus(); c?.visibilityChanged(); });
  }
  return c;
}

class Changes {
  enabled = false;
  forceEnabled = false;
  private blameEnabled = false;
  private blameCache?: { key: string; lines: LineAuthor[] };
  private editTimer?: ReturnType<typeof setTimeout>;
  private get watching() { return this.enabled || this.blameEnabled; }
  base?: Base;
  count?: { current: number; total: number };
  private switching = false;
  private source?: ChangesSource;
  private commit?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private revision = 0;
  private cachedBases = new Map<string, string>();
  private api?: GitApi;
  private discoveryAttempted = false;
  private repoRoot?: string;
  private repoWatch?: vscode.Disposable;
  private apiWatch?: vscode.Disposable;
  constructor(readonly document: vscode.TextDocument, readonly panel: vscode.WebviewPanel, private readonly post: (m: HostMessage) => void) {}
  showGitChanges(source: GitBase, commit?: string) {
    this.forceEnabled = true;
    this.source = source;
    this.commit = commit;
    this.configure();
  }

  configure() {
    const key = targetKey(this.document.uri, this.panel.viewColumn);
    const request = pending.get(key);
    if (request) {
      pending.delete(key);
      if (request.expires > Date.now()) {
        this.forceEnabled = true;
        this.source = request.source;
        this.commit = request.commit;
      }
    }
    this.enabled = this.forceEnabled || enabled(this.document);
    this.post({ type: 'changesState', enabled: this.enabled });
    this.blameEnabled = config(this.document).get(blameSetting, true);
    if (!this.blameEnabled) this.post({ type: 'blame', source: '', lines: [] });
    if (!this.enabled) { this.base = undefined; this.count = undefined; this.cachedBases.clear(); }
    if (this.watching) void this.refresh();
    else this.dispose();
    updateStatus();
  }

  dispose() {
    clearTimeout(this.timer);
    clearTimeout(this.editTimer);
    this.blameCache = undefined;
    this.revision++;
    this.apiWatch?.dispose();
    this.repoWatch?.dispose();
    this.api = undefined;
    this.discoveryAttempted = false;
    this.repoRoot = undefined;
    this.base = undefined;
    this.cachedBases.clear();
    this.count = undefined;
  }

  resetSource() {
    this.source = undefined;
    this.commit = undefined;
    if (this.enabled) void this.refresh();
  }

  retryDiscovery() {
    this.discoveryAttempted = false;
    this.schedule(300);
  }

  scheduleEdit() {
    if (!this.blameEnabled || !this.panel.visible) return;
    clearTimeout(this.editTimer);
    this.editTimer = setTimeout(() => void this.refresh(true), 1500);
  }

  visibilityChanged() {
    if (!this.panel.visible) clearTimeout(this.editTimer);
    else if (this.blameEnabled) this.schedule(0);
  }

  schedule(ms: number) {
    if (!this.watching) return;
    clearTimeout(this.timer);
    clearTimeout(this.editTimer);
    this.revision++;
    this.timer = setTimeout(() => void this.refresh(), ms);
  }

  private watch(api: GitApi | undefined) {
    if (api !== this.api) {
      this.apiWatch?.dispose();
      this.api = api;
      this.apiWatch = api && vscode.Disposable.from(
        api.onDidChangeState(() => this.schedule(0)),
        api.onDidOpenRepository(() => this.schedule(300)), api.onDidCloseRepository(() => {
          this.repoWatch?.dispose(); this.repoRoot = undefined; this.schedule(300);
        }),
      );
    }
    const file = gitFile(api, this.document.uri);
    const root = file?.repo.rootUri.toString();
    if (root !== this.repoRoot) {
      this.cachedBases.clear();
      this.blameCache = undefined;
      this.repoWatch?.dispose();
      this.repoRoot = root;
      if (file) {
        const refresh = () => { this.blameCache = undefined; this.schedule(300); };
        // Git's API may not report an external commit promptly for a custom
        // editor outside the workspace. Watch only the local Git refs as well.
        const refs = vscode.workspace.createFileSystemWatcher(
          new vscode.RelativePattern(file.repo.rootUri, '.git/{HEAD,refs/heads/**,packed-refs}'));
        this.repoWatch = vscode.Disposable.from(file.repo.state.onDidChange(refresh), refs,
          refs.onDidCreate(refresh), refs.onDidChange(refresh), refs.onDidDelete(refresh));
      }
    }
    return file;
  }

  private async lineAuthors(file: ReturnType<typeof gitFile>, text: string): Promise<LineAuthor[] | undefined> {
    if (!file || Buffer.byteLength(text) > MAX_BYTES) return;
    const key = JSON.stringify([file.repo.rootUri.toString(), file.repo.state.HEAD?.commit,
      createHash('sha256').update(text).digest('hex')]);
    if (this.blameCache?.key === key) return this.blameCache.lines;
    const revision = this.revision;
    const lines = await currentBlame(file, text);
    if (lines && revision === this.revision) this.blameCache = { key, lines };
    return lines;
  }

  async refresh(blameOnly = false) {
    if (!this.watching || (blameOnly && !this.panel.visible)) return;
    clearTimeout(this.timer);
    clearTimeout(this.editTimer);
    const revision = ++this.revision;
    const api = await gitApi(this.document.uri);
    if (revision !== this.revision || !this.watching) return;
    let file = this.watch(api);
    // Subscribe before checking state so a completed initial scan cannot be missed.
    if (api?.state === 'uninitialized') return;
    if (api && !file && !this.discoveryAttempted) {
      this.discoveryAttempted = true;
      await discoverGitRepository(api, this.document.uri);
      if (revision !== this.revision || !this.watching) return;
      file = this.watch(api);
    }
    const text = this.document.getText();
    const version = this.document.version;
    const current = () => revision === this.revision && version === this.document.version && this.watching;
    const getAuthors = () => this.lineAuthors(file, text);
    // Blame belongs to the current text, independent of the selected changes base.
    const added = this.blameEnabled ? getAuthors().then(lines => {
      if (current() && this.blameEnabled)
        this.post({ type: 'blame', source: lines?.length ? text : '', lines: lines ?? [] });
      return lines;
    }) : undefined;
    if (blameOnly || !this.enabled) { await added; return; }
    const head = file?.repo.state.HEAD?.commit;
    const sources: ChangesSourceOption[] = [{ source: 'save', label: 'Last save', detail: 'Unsaved changes since the last save' }];
    if (file) sources.push(
      { source: 'staged', label: 'Staged', detail: 'Changes since the staged version' },
      { source: 'head', label: head ? 'HEAD · ' + head.slice(0, 7) : 'HEAD', detail: 'Everything since the last commit' },
      { source: 'commit', label: this.commit ? this.commit.slice(0, 7) : 'Earlier commit…', detail: 'Changes since an earlier commit', commit: this.commit },
    );
    let source = this.source ?? config(this.document).get<ChangesSource>(sourceSetting, 'head');
    if (!file || !sources.some(s => s.source === source) || (source === 'commit' && !this.commit)) source = 'save';
    const option = sources.find(s => s.source === source)!;
    const message: Base = { type: 'changesBase', source, label: option.label, text: null, sources };
    const ref = source === 'staged' ? '' : source === 'commit' ? this.commit! : head ?? 'HEAD';
    const cacheKey = source === 'head' || source === 'commit' ? JSON.stringify([file?.repo.rootUri.toString(), ref, head]) : undefined;
    if (cacheKey && this.cachedBases.has(cacheKey)) {
      message.text = this.cachedBases.get(cacheKey)!;
    } else try {
      // VS Code Git's repository.buffer constructs `ref:path`; empty ref is the index.
      if (source === 'save' && (await vscode.workspace.fs.stat(this.document.uri)).size > MAX_BYTES) {
        message.error = 'Base exceeds 1 MB.';
      } else {
        const text = source === 'save'
          ? Buffer.from(await vscode.workspace.fs.readFile(this.document.uri)).toString('utf8')
          : await file!.repo.show(ref, this.document.uri.fsPath);
        if (Buffer.byteLength(text) > MAX_BYTES) message.error = 'Base exceeds 1 MB.';
        else message.text = text;
      }
    } catch { message.error = 'Could not read the selected base.'; }
    if (revision !== this.revision || !this.enabled) return;
    if (cacheKey && message.text !== null) {
      this.cachedBases.set(cacheKey, message.text);
      if (this.cachedBases.size > 4) {
        const oldest = this.cachedBases.keys().next().value;
        if (oldest !== undefined) this.cachedBases.delete(oldest);
      }
    }
    this.base = message;
    this.post(message);
    updateStatus();
    if (file && message.text !== null && current()) {
      const lines = await (added ?? getAuthors());
      if (!lines || !current()) return;
      const authors = await blame(file, lines, message.text, source === 'head' || source === 'commit' ? ref : undefined,
        () => this.enabled && revision === this.revision && version === this.document.version);
      if (authors && revision === this.revision && version === this.document.version && this.enabled) {
        this.base = { ...message, authors };
        this.post(this.base);
      }
    }
  }

  navigate(dir: 1 | -1) {
    if (this.enabled) this.post({ type: 'changesNavigate', dir });
  }

  async pick() {
    if (!this.enabled || !this.base) return;
    const choice = await vscode.window.showQuickPick(this.base.sources.map(s => ({
      ...s, label: s.source === 'commit' ? 'Earlier commit…' : s.label,
    })), { placeHolder: 'Show changes since…' });
    if (choice) await this.select(choice.source);
  }

  private async pickCommit() {
    if (!this.enabled) return;
    const file = gitFile(await gitApi(this.document.uri), this.document.uri);
    if (!file) return;
    try {
      const choice = await vscode.window.showQuickPick(await commits(file), { placeHolder: 'Choose an earlier commit' });
      if (choice && this.enabled) await this.select('commit', choice.commit);
    } catch { void vscode.window.showInformationMessage('Could not read Git history.'); }
  }

  private async select(source: ChangesSource, commit?: string) {
    if (!this.enabled) return;
    if (source === 'commit' && !commit) return this.pickCommit();
    if (source === 'commit' && !validCommit(commit!)) return;
    this.source = source;
    this.commit = source === 'commit' ? commit : undefined;
    await this.refresh();
  }

  async compare(commit?: string, switching = false) {
    if (!commit && (!this.enabled || !this.base)) return;
    const uri = this.document.uri;
    const api = await gitApi(uri);
    if (commit) {
      if (!validCommit(commit) || !gitFile(api, uri)) return;
      await openRenderedDiff(api!.toGitUri(uri, commit + '~1'), api!.toGitUri(uri, commit), undefined, this.panel.viewColumn);
      return;
    }
    if (!this.base || this.base.text === null) return;
    const source = this.base.source;
    if (source !== 'save' && !gitFile(api, uri)) return;
    const original = source === 'save' ? uri.with({ scheme: 'md-saved', query: String(++snapshotId) })
      : api!.toGitUri(uri, source === 'staged' ? '' : source === 'commit' ? this.base.sources.find(s => s.source === 'commit')!.commit! : 'HEAD');
    if (source === 'save') savedSnapshots.set(original.toString(), this.base.text);
    const label = this.base.label + ' ↔ ' + vscode.workspace.asRelativePath(uri);
    try {
      if (switching) {
        if (this.panel.active) await switchToRenderedComparison(original, uri, label, this.panel.viewColumn);
      } else await openRenderedDiff(original, uri, label, this.panel.viewColumn);
    } finally { savedSnapshots.delete(original.toString()); }
  }

  async handle(m: WebviewMessage) {
    if (m.type === 'changesStatus') {
      if (m.current <= m.total && (this.enabled || m.total === 0)) {
        this.count = { current: m.current, total: m.total };
        updateStatus();
      }
      return;
    }
    if (m.type === 'changesSwitchCompare' && this.panel.active && this.enabled && !this.switching &&
      this.base?.source !== 'save' && this.count?.total) {
      this.switching = true;
      try { await this.compare(undefined, true); } finally { this.switching = false; }
      return;
    }
    if (this.watching && this.panel.active && m.type === 'changesOpenCommit') return this.compare(m.commit);
  }
}
