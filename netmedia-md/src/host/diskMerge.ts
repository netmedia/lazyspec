// Watch dirty Markdown working copies and apply disk changes only after an explicit editor action.
import * as vscode from 'vscode';
import type { HostMessage, ResolveMerge, RespondToDiskChange } from '../protocol';
import { MergeConflicts, type MergeResult, replacement } from '../shared/merge3';
import { rememberDraft } from './drafts';
import { MAX_EDIT_BYTES } from './webviewMessage';
import { key } from './workspace';

type PinnedDraft = MergeResult & { draft: string };
type Queue = (run: () => Promise<void>) => Promise<void>;
type MergeMessage = Extract<HostMessage, { type: 'diskChange' | 'diskMerge' }>;
const norm = (text: string) => text.replace(/\r\n/g, '\n');
const fits = (text: string) => Buffer.byteLength(text) <= MAX_EDIT_BYTES;

export function replaceText(doc: vscode.TextDocument, old: string, next: string): PromiseLike<boolean> {
  if (doc.isClosed) return Promise.resolve(false);
  if (old === next) return Promise.resolve(true);
  const { from, to, text } = replacement(old, next), edit = new vscode.WorkspaceEdit();
  edit.replace(doc.uri, new vscode.Range(doc.positionAt(from), doc.positionAt(to)), text);
  return vscode.workspace.applyEdit(edit);
}

async function readDisk(doc: vscode.TextDocument) {
  if ((await vscode.workspace.fs.stat(doc.uri)).size > MAX_EDIT_BYTES) return;
  const bytes = await vscode.workspace.fs.readFile(doc.uri);
  return bytes.length <= MAX_EDIT_BYTES ? vscode.workspace.decode(bytes, { encoding: doc.encoding }) : undefined;
}

export function diskComparison(context: vscode.ExtensionContext) {
  const snapshots = new Map<string, string>();
  let sequence = 0;
  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider('md-disk', {
    provideTextDocumentContent: uri => snapshots.get(uri.toString()),
  }));
  return async (doc: vscode.TextDocument, disk: string, column?: vscode.ViewColumn) => {
    const original = doc.uri.with({ scheme: 'md-disk', query: String(++sequence), fragment: '' });
    const id = original.toString();
    snapshots.set(id, disk);
    try {
      await vscode.commands.executeCommand('vscode.diff', original, doc.uri, `${doc.uri.path.split('/').pop()} on disk ↔ unsaved`, {
        viewColumn: column, override: 'default',
      });
    } finally { snapshots.delete(id); }
  };
}

export class DiskMerge {
  private readonly conflicts = new MergeConflicts();
  private readonly draftKey: string;
  private readonly saved: vscode.Disposable;
  private base?: string;
  private seenDisk?: string;
  private watch?: vscode.FileSystemWatcher;
  private queued = false;
  private disposed = false;
  private notice = 0;
  private count = 0;
  private applying?: 'merge' | 'resolve';

  constructor(
    private readonly doc: vscode.TextDocument,
    private readonly storage: vscode.Memento,
    private readonly queue: Queue,
    private readonly post: (message: MergeMessage) => void,
  ) {
    const text = doc.getText();
    this.draftKey = 'mdEditor.merge.' + key(doc.uri);
    this.conflicts.restore(storage.get<MergeResult>(this.draftKey), text);
    // Recover a checkpoint left behind by a previous version of the extension.
    const legacyKey = 'working.' + this.draftKey;
    const legacy = storage.get<{ disk?: string; text: string }>(legacyKey);
    this.base = doc.isDirty ? legacy?.disk : text;
    if (legacy) void (async () => {
      if (legacy.text !== text) await rememberDraft(doc.uri, legacy.text);
      await storage.update(legacyKey, undefined);
    })().catch(() => {});
    this.saved = vscode.workspace.onDidSaveTextDocument(saved => {
      if (saved !== doc || doc.isDirty) return;
      this.base = doc.getText();
      this.seenDisk = undefined;
      this.track();
    });
    this.track();
  }

  get editing() { return this.applying !== undefined; }

  dispose() {
    this.disposed = true;
    this.watch?.dispose();
    this.saved.dispose();
  }

  publish(post = this.post) {
    if (this.count) post({ type: 'diskChange', notice: this.notice, count: this.count });
    if (this.conflicts.items.length) this.publishConflicts(post);
  }

  changed(edits: readonly vscode.TextDocumentContentChangeEvent[]) {
    if (this.applying !== 'merge' && this.conflicts.items.length && edits.length) {
      this.conflicts.move(edits, this.doc.getText());
      if (!this.applying) this.publishConflicts();
    }
    this.track();
  }

  private publishConflicts(post = this.post, merged?: true) {
    const cards = this.conflicts.items.map(({ id, from, mine, external }) =>
      ({ id, line: this.doc.positionAt(from).line, mine, external }));
    post({ type: 'diskMerge', version: this.doc.version, cards, merged });
  }

  private dismiss() {
    if (!this.count) return;
    this.count = 0;
    this.post({ type: 'diskChange', notice: this.notice, count: 0 });
  }

  private observe(disk: string) {
    const last = this.seenDisk;
    this.seenDisk = disk;
    if (last === disk || (last === undefined && (this.base === undefined || norm(disk) === norm(this.base)))) return;
    this.post({ type: 'diskChange', notice: ++this.notice, count: ++this.count });
  }

  private inspect() {
    if (this.queued) return;
    this.queued = true;
    void this.queue(async () => {
      this.queued = false;
      if (!this.watch || this.disposed || !this.doc.isDirty) return;
      const disk = await readDisk(this.doc);
      if (disk !== undefined && !this.disposed && this.doc.isDirty) this.observe(disk);
    }).catch(() => { /* An atomic write may briefly leave no file to read. */ });
  }

  private track() {
    const doc = this.doc;
    if (!doc.isDirty) {
      this.watch?.dispose();
      this.watch = undefined;
      this.dismiss();
      // The content event can arrive before VS Code reports the dirty transition.
      const version = doc.version, text = doc.getText();
      if (text !== this.base) void readDisk(doc).then(disk => {
        if (!this.disposed && !doc.isDirty && doc.version === version && disk !== undefined && norm(disk) === norm(text)) {
          this.base = text;
          this.seenDisk = disk;
        }
      }).catch(() => {});
      return;
    }
    if (this.watch) return;
    const name = doc.uri.path.split('/').pop()!;
    const pattern = new vscode.RelativePattern(vscode.Uri.joinPath(doc.uri, '..'), /[^\w. -]/u.test(name) ? '*' : name);
    this.watch = vscode.workspace.createFileSystemWatcher(pattern, false, false, true);
    const changed = (uri: vscode.Uri) => { if (key(uri) === key(doc.uri)) this.inspect(); };
    this.watch.onDidChange(changed);
    this.watch.onDidCreate(changed);
    this.inspect();
  }

  async respond(
    request: RespondToDiskChange, compare: (disk: string) => Promise<void>, currentView: () => boolean,
  ): Promise<void> {
    const doc = this.doc;
    const currentNotice = () => !this.disposed && doc.isDirty && this.count > 0 && request.notice === this.notice;
    if (!currentNotice()) return;
    if (request.action === 'keepMine' || request.action === 'close') return this.dismiss();
    const disk = await readDisk(doc);
    if (disk === undefined || !currentNotice()) return;
    this.observe(disk);
    if (!currentNotice() || !currentView()) return;
    if (request.action === 'compare') return compare(disk);
    const old = doc.getText(), version = doc.version;
    const eol = doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const draft = this.conflicts.snapshot(old);
    if (!fits(old) || !fits(draft.mine)) throw new Error('Merge draft exceeds the edit limit.');
    const result = draft.merge(this.base, norm(disk).replace(/\n/g, eol), eol);
    if (!fits(result.text)) throw new Error('Merged text exceeds the edit limit.');
    const prior = this.storage.get<PinnedDraft>(this.draftKey);
    const pinned = result.conflicts.length ? { ...result, draft: draft.mine } : undefined;
    if (pinned) await this.storage.update(this.draftKey, pinned);
    let applied = false;
    try {
      if (!currentNotice() || !currentView() || doc.version !== version) return;
      this.applying = 'merge';
      applied = await replaceText(doc, old, result.text);
    } finally {
      this.applying = undefined;
      if (!applied && pinned) await this.storage.update(this.draftKey, prior);
    }
    if (!applied) return;
    if (doc.getText() === result.text) this.conflicts.replace(result.conflicts, result.text);
    else {
      this.conflicts.replace([], '');
      this.conflicts.restore(pinned, doc.getText());
    }
    this.dismiss();
    this.publishConflicts(this.post, this.conflicts.items.length ? undefined : true);
    if (!pinned && prior) await this.storage.update(this.draftKey, undefined);
  }

  async resolve(request: ResolveMerge): Promise<void> {
    const doc = this.doc;
    if (this.disposed || request.version !== doc.version) return;
    const old = doc.getText();
    const next = this.conflicts.resolve(request.id, request.choice, old, doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n');
    if (next === undefined) return;
    this.applying = 'resolve';
    try {
      if (!await replaceText(doc, old, next)) return;
    } finally { this.applying = undefined; }
    this.conflicts.remove(request.id);
    const snapshot = this.conflicts.saved();
    const draft = this.storage.get<PinnedDraft>(this.draftKey)?.draft;
    await this.storage.update(this.draftKey, snapshot && { ...snapshot, draft });
    this.publishConflicts();
  }
}
