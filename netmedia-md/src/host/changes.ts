// Per-panel track-changes and blame lifecycle: source selection, refreshes, commands and status.
import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import { MAX_BYTES, type ChangesReview, type ChangesSource, type ChangesSourceOption, type HostMessage, VIEW_TYPE, type LineAuthor, type ReviewAction, type WebviewMessage } from '../protocol';
import { ghostSourceHash } from '../shared/ghostSource';
import { acceptedText, isChangesReview, lf, rejectedEdits, reviewRanges } from '../webview/changes/reviewText';
import { assertNoConflicts, blame, currentBlame, commits, discoverGitRepository, gitApi, gitFile, readChangesBase, readHistoricalBase, readReviewIndex, readSavedText, stageReview, unreadableChangesBase, validCommit, watchGitApi, watchGitRepository, type GitApi } from './changesGit';
import { branchOption, branchRefs, branchSnapshot, isSourcePick, listBranches, rememberBranch } from './changesBranch';
import { blameSetting, config, enabled, registerChangesUi, sourceSetting, toggleChanges, updateChangesStatus } from './changesStatus';
import { gitComparisonBase, openRenderedDiff, switchToRenderedComparison } from './compare';
import { entriesFor } from './provider';

type Base = Extract<HostMessage, { type: 'changesBase' }>;
const panels = new Map<vscode.WebviewPanel, Changes>();
const reviewTargets = new WeakMap<vscode.TextDocument, string>();
export const isReviewUpdate = (document: vscode.TextDocument, text: string) => reviewTargets.get(document) === text;
const savedSnapshots = new Map<string, string>();
let snapshotId = 0;
type GitBase = 'head' | 'staged' | 'commit';
const pending = new Map<string, { source: GitBase; commit?: string; expires: number }>();
const targetKey = (uri: vscode.Uri, column?: vscode.ViewColumn) => JSON.stringify([uri.toString(), column]);
/** Route an SCM change into a particular Word view without changing document or global track-changes settings. */
export async function openTrackedDocument(uri: vscode.Uri, original: vscode.Uri, column: vscode.ViewColumn, preview: boolean, current: () => boolean) {
  const api = await gitApi(uri);
  const file = gitFile(api, uri);
  if (!file || !current()) return false;
  let { source, commit } = gitComparisonBase(original, uri, file.repo.state);
  // SCM's "~" is a working-tree comparison, including when HEAD and index initially match.
  try { if (JSON.parse(original.query).ref === '~') source = 'staged'; } catch { /* Other diff providers. */ }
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
const updateStatus = () => updateChangesStatus(active());
let branchState: vscode.Memento | undefined;
export function registerChanges(state: vscode.Memento): vscode.Disposable {
  branchState = state;
  return vscode.Disposable.from(
    registerChangesUi(active, () => panels.values()),
    vscode.workspace.registerTextDocumentContentProvider('md-saved', {
      provideTextDocumentContent: uri => savedSnapshots.get(uri.toString()),
    }),
    { dispose: () => { savedSnapshots.clear(); pending.clear(); } },
  );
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
    // This review channel validates its own range-bearing payload before dispatch.
    panel.webview.onDidReceiveMessage((input: unknown) => {
      if (isChangesReview(input) || isSourcePick(input)) void c?.handle(input);
      else if (input && typeof input === 'object' && 'type' in input && input.type === 'changesToggle')
        void c?.handle({ type: 'changesToggle' });
    });
    panel.onDidDispose(() => { c?.dispose(); panels.delete(panel); updateStatus(); });
    panel.onDidChangeViewState(() => { updateStatus(); c?.visibilityChanged(); });
  }
  return c;
}

export class Changes {
  enabled = false;
  forceEnabled = false;
  private blameEnabled = false;
  private blameCache?: { key: string; lines: LineAuthor[] };
  private editTimer?: ReturnType<typeof setTimeout>;
  base?: Base;
  count?: { current: number; total: number };
  private switching = false;
  private source?: ChangesSource;
  private commit?: string;
  private branchBase?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private revision = 0;
  private nextBaseId = 0;
  private reviewing = false;
  private cachedBases = new Map<string, string>();
  private api?: GitApi;
  private discoveryAttempted = false;
  private repoRoot?: string;
  private repoWatch?: vscode.Disposable;
  private apiWatch?: vscode.Disposable;
  constructor(readonly document: vscode.TextDocument, readonly panel: vscode.WebviewPanel, private readonly post: (m: HostMessage) => void, private readonly state = branchState) {}
  private disposed = false;
  private get watching() { return this.enabled || this.blameEnabled; }
  showGitChanges(source: GitBase, commit?: string) {
    this.forceEnabled = true;
    this.base = undefined;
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
    void this.refresh();
    updateStatus();
  }

  dispose() {
    this.disposed = true;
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
    this.base = undefined;
    this.source = undefined;
    this.commit = undefined;
    void this.refresh();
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
    if (this.disposed) return;
    clearTimeout(this.timer);
    clearTimeout(this.editTimer);
    this.revision++;
    this.timer = setTimeout(() => void this.refresh(), ms);
  }

  private watch(api: GitApi | undefined) {
    if (api !== this.api) {
      this.apiWatch?.dispose();
      this.api = api;
      this.apiWatch = api && watchGitApi(api, ms => this.schedule(ms), () => {
        this.repoWatch?.dispose(); this.repoRoot = undefined;
      });
    }
    const file = gitFile(api, this.document.uri);
    const root = file?.repo.rootUri.toString();
    if (root !== this.repoRoot) {
      this.cachedBases.clear();
      this.blameCache = undefined;
      this.repoWatch?.dispose();
      this.repoRoot = root;
      if (file) this.repoWatch = watchGitRepository(file, () => { this.blameCache = undefined; this.schedule(300); });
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
    if (this.disposed || (blameOnly && !this.panel.visible)) return;
    clearTimeout(this.timer);
    clearTimeout(this.editTimer);
    const revision = ++this.revision;
    const api = await gitApi(this.document.uri);
    if (revision !== this.revision) return;
    let file = this.watch(api);
    // Subscribe before checking state so a completed initial scan cannot be missed.
    if (api?.state === 'uninitialized') return;
    if (api && !file && !this.discoveryAttempted) {
      this.discoveryAttempted = true;
      await discoverGitRepository(api, this.document.uri);
      if (revision !== this.revision) return;
      file = this.watch(api);
    }
    const text = this.watching ? this.document.getText() : '';
    const version = this.document.version;
    const current = () => revision === this.revision && version === this.document.version && this.watching;
    const getAuthors = () => this.lineAuthors(file, text);
    // Blame belongs to the current text, independent of the selected changes base.
    const added = this.blameEnabled ? getAuthors().then(lines => {
      if (current() && this.blameEnabled)
        this.post({ type: 'blame', source: lines?.length ? text : '', lines: lines ?? [] });
      return lines;
    }) : undefined;
    if (blameOnly) { await added; return; }
    const head = file?.repo.state.HEAD?.commit;
    const sources: ChangesSourceOption[] = [{ source: 'save', label: 'Last save', detail: 'Unsaved changes since the last save' }];
    if (file) sources.push(
      { source: 'staged', label: 'Staged', detail: 'Changes since the staged version' },
      { source: 'head', label: head ? 'HEAD · ' + head.slice(0, 7) : 'HEAD', detail: 'Everything since the last commit' },
    );
    const branches = file && await branchRefs(file).catch(() => null);
    const branch = file && branches ? await branchOption(file, this.state, branches) : undefined;
    if (revision !== this.revision) return;
    let source = this.source ?? config(this.document).get<ChangesSource>(sourceSetting, 'staged');
    if (branch) sources.push(branch);
    if (source === 'branch' && branches === null) {
      sources.push(this.base?.sources.find(s => s.source === 'branch' && s.target) ??
        { source: 'branch', label: 'Branch', detail: 'Could not read the comparison branch' });
    } else if (!file || (source === 'branch' && !branch) || (source === 'commit' && !this.commit)) source = 'save';
    if (file) sources.push(
      { source: 'branch', label: 'Branch…', detail: 'Choose a local or remote branch' },
      { source: 'commit', label: this.commit ? this.commit.slice(0, 7) : 'Earlier commit…', detail: 'Changes since an earlier commit', commit: this.commit },
    );
    const option = sources.find(s => s.source === source) ?? sources[0];
    source = option.source;
    if (!this.enabled) {
      this.post({ type: 'changesBase', source, label: option.label, text: null, sources });
      await added;
      return;
    }
    const snapshot = file && branches && source === 'branch' && option.target
      ? await branchSnapshot(file, option.target, branches).catch(() => null) : undefined;
    if (revision !== this.revision) return;
    const branchBase = snapshot?.base;
    const ref = source === 'branch' ? branchBase ?? '' : source === 'staged' ? '' : source === 'commit' ? this.commit! : head ?? 'HEAD';
    const cacheKey = source === 'branch' || source === 'head' || source === 'commit' ? JSON.stringify([file?.repo.rootUri.toString(), ref, snapshot?.head ?? head]) : undefined;
    const cached = cacheKey ? this.cachedBases.get(cacheKey) : undefined;
    const content = source === 'branch' && (branches === null || snapshot === null) ? unreadableChangesBase()
      : await readChangesBase(file, this.document.uri, { source, ref, cached, headRef: snapshot?.head, gitAvailable: !!api });
    const message: Base = { type: 'changesBase', source, label: option.label, sources, ...content };
    if (file?.repo.state.mergeChanges?.length) message.blocked = 'Resolve the Git merge conflicts before reviewing changes.';
    if (revision !== this.revision || !this.enabled) return;
    if (cacheKey && message.text !== null) {
      this.cachedBases.set(cacheKey, message.text);
      if (this.cachedBases.size > 4) {
        const oldest = this.cachedBases.keys().next().value;
        if (oldest !== undefined) this.cachedBases.delete(oldest);
      }
    }
    if (message.blocked && this.base?.blocked !== message.blocked)
      void vscode.window.showInformationMessage(message.blocked);
    const sameBase = this.base && this.base.source === source && this.base.label === message.label &&
      this.base.head === message.head && this.branchBase === branchBase && this.base.text === message.text && this.base.blocked === message.blocked &&
      this.base.unavailable?.label === message.unavailable?.label;
    message.baseId = sameBase ? this.base!.baseId : ++this.nextBaseId;
    this.branchBase = branchBase;
    this.base = message;
    this.post(message);
    updateStatus();
    if (file && message.text !== null && current()) {
      const lines = await (added ?? getAuthors());
      if (!lines || !current()) return;
      const authors = await blame(file, lines, message.text, source === 'branch' || source === 'head' || source === 'commit' ? ref : undefined,
        () => this.enabled && revision === this.revision && version === this.document.version);
      if (authors && revision === this.revision && version === this.document.version && this.enabled) {
        this.base = { ...message, authors };
        this.post(this.base);
      }
    }
  }

  navigate(dir: 1 | -1) {
    if (!this.enabled) return;
    if (this.base?.unavailable) void vscode.window.showInformationMessage('No changes to review.');
    else this.post({ type: 'changesNavigate', dir });
  }

  reviewAll(action: ReviewAction) {
    if (this.base?.blocked) { void vscode.window.showInformationMessage(this.base.blocked); return; }
    if (this.enabled && this.base?.text != null && (action === 'reject' || this.base.source !== 'save'))
      this.post({ type: 'changesReviewAll', action });
  }

  private async review(request: ChangesReview) {
    if (!this.enabled || !this.panel.active) return;
    if (this.reviewing) { void vscode.window.showInformationMessage('A review action is still running.'); return; }
    this.reviewing = true;
    const stale = 'The document or comparison base changed. Review the refreshed change and try again.';
    try {
      // The card flushes pending typing through the normal editor channel first.
      await entriesFor(this.document.uri).find(entry => entry.panel === this.panel)?.writes;
      const base = this.base;
      if (!base || base.text === null || base.baseId !== request.baseId) throw new Error(base?.blocked ?? stale);
      if (base.blocked) throw new Error(base.blocked);
      const { document } = this;
      const version = document.version;
      const current = () => this.enabled && this.panel.active && this.base?.baseId === request.baseId && document.version === version;
      const source = document.getText(), text = lf(source), before = lf(base.source === 'branch' ? base.head ?? '' : base.text);
      if (ghostSourceHash(text) !== request.sourceHash) throw new Error(stale);
      const ranges = reviewRanges(request.ranges, before, text);
      const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
      const file = gitFile(await gitApi(document.uri), document.uri);
      if (!file && base.source !== 'save') throw new Error('Review requires an available Git repository.');
      if (file && (base.source === 'head' || base.source === 'branch')) {
        const head = await readHistoricalBase(file, document.uri, 'HEAD');
        if (head === undefined || lf(head) !== before) throw new Error(stale);
      }
      if (request.action === 'accept') {
        if (!file || base.source === 'save') throw new Error('Accept requires a Git comparison base.');
        await stageReview(file, before, acceptedText(before, text, ranges), current, eol, base.source === 'staged', document.encoding === 'utf8bom');
        if (this.base?.baseId === request.baseId) { this.source = base.source === 'branch' ? 'branch' : 'staged'; this.commit = undefined; }
      } else {
        if (base.source === 'staged' && file) {
          const index = await readReviewIndex(file);
          if (!index.oid || lf(index.text) !== before) throw new Error(stale);
        } else {
          if (file) await assertNoConflicts(file);
          if (base.source === 'save' && lf(await readSavedText(document.uri)) !== before)
            throw new Error(stale);
        }
        if (!current()) throw new Error(stale);
        const edit = new vscode.WorkspaceEdit();
        const edits = rejectedEdits(before, source, ranges, eol);
        const expected: string[] = [];
        let offset = 0;
        for (const r of edits) {
          edit.replace(document.uri, new vscode.Range(document.positionAt(r.from), document.positionAt(r.to)), r.text);
          expected.push(source.slice(offset, r.from), r.text);
          offset = r.to;
        }
        expected.push(source.slice(offset));
        reviewTargets.set(document, expected.join(''));
        try {
          if (!await vscode.workspace.applyEdit(edit)) throw new Error('VS Code could not apply the rejection. Select the change again.');
        } finally {
          reviewTargets.delete(document);
        }
      }
    } catch (error) {
      void vscode.window.showWarningMessage(error instanceof Error ? error.message : 'Could not review this change.');
    } finally {
      this.reviewing = false;
      await this.refresh();
    }
  }

  async pick() {
    if (!this.enabled || !this.base) return;
    const choice = await vscode.window.showQuickPick(this.base.sources.map(s => ({
      ...s, label: s.source === 'commit' ? 'Earlier commit…' : s.label,
    })), { placeHolder: 'Show changes since…' });
    if (choice) await this.select(choice.source, undefined, choice.target);
  }

  private async pickCommit() {
    const file = gitFile(await gitApi(this.document.uri), this.document.uri);
    if (!file) return;
    try {
      const choice = await vscode.window.showQuickPick(await commits(file), { placeHolder: 'Choose an earlier commit' });
      if (choice && !this.disposed) await this.select('commit', choice.commit);
    } catch { void vscode.window.showInformationMessage('Could not read Git history.'); }
  }

  private async select(source: ChangesSource, commit?: string, target?: string) {
    if (this.disposed) return;
    if (source === 'branch') {
      const file = gitFile(await gitApi(this.document.uri), this.document.uri);
      if (!file) return;
      try {
        if (!target) {
          target = await vscode.window.showQuickPick(await listBranches(file), { placeHolder: 'Choose a comparison branch' });
          if (!target || this.disposed) return;
        }
        if (!await rememberBranch(file, this.state, target)) return;
      } catch { void vscode.window.showInformationMessage('Could not remember the selected branch.'); return; }
    }
    if (source === 'commit' && !commit) return this.pickCommit();
    if (source === 'commit' && !validCommit(commit!)) return;
    this.base = undefined;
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
      : api!.toGitUri(uri, source === 'branch' ? this.branchBase! : source === 'staged' ? '' : source === 'commit' ? this.base.sources.find(s => s.source === 'commit')!.commit! : 'HEAD');
    if (source === 'save') savedSnapshots.set(original.toString(), this.base.text);
    const label = this.base.label + ' ↔ ' + vscode.workspace.asRelativePath(uri);
    try {
      if (switching) {
        if (this.panel.active) await switchToRenderedComparison(original, uri, label, this.panel.viewColumn);
      } else await openRenderedDiff(original, uri, label, this.panel.viewColumn);
    } finally { savedSnapshots.delete(original.toString()); }
  }
  async handle(m: WebviewMessage) {
    if (m.type === 'changesToggle' && this.panel.active) return toggleChanges(this);
    if (isSourcePick(m) && this.panel.active) return this.select(m.source, m.commit, m.target);
    if (isChangesReview(m)) return this.review(m);
    if (m.type === 'changesStatus') {
      if (m.current <= m.total && (m.total === 0 || (this.enabled && this.base?.text != null))) {
        this.count = { current: m.current, total: m.total };
        updateStatus();
      }
      return;
    }
    if (m.type === 'changesSwitchCompare' && this.panel.active && this.enabled && !this.switching &&
      this.base?.text != null && this.base.source !== 'save' && this.count?.total) {
      this.switching = true;
      try { await this.compare(undefined, true); } finally { this.switching = false; }
      return;
    }
    if (this.watching && this.panel.active && m.type === 'changesOpenCommit') return this.compare(m.commit);
  }
}
