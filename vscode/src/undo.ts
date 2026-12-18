// Undo: every change to openspec/ since the last git commit (yours, LazySpec's or the agent's), by file and by
// piece; a piece's diff on a click; a piece undone, or a whole file put back as committed. A commit empties it.

import * as path from 'path';
import * as vscode from 'vscode';
import { Project } from './model';
import { changedSyncRecords, fileHunks, git, Hunk, hunkSummary, undoFile, UndoFile, undoFiles, undoHunk, undoMany, undoRows, undoSyncRecord } from './ops';

export type UndoNode =
  | { kind: 'project'; project: Project; files: UndoFile[] }
  | { kind: 'file'; project: Project; file: UndoFile }
  | { kind: 'hunk'; project: Project; file: UndoFile; hunk: Hunk }
  | { kind: 'none'; text: string };

/** HEAD's version of a file: lazyspec-head:/<rel>?<root>. */
export class HeadContent implements vscode.TextDocumentContentProvider {
  static scheme = 'lazyspec-head';
  static uri(root: string, rel: string): vscode.Uri { return vscode.Uri.from({ scheme: HeadContent.scheme, path: '/' + rel, query: root }); }
  provideTextDocumentContent(uri: vscode.Uri): string {
    return git(uri.query, ['show', `HEAD:${uri.path.replace(/^\//, '')}`]).out;
  }
}

export class UndoTree implements vscode.TreeDataProvider<UndoNode> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  private rows = new Map<string, UndoFile[] | null>();
  /** The projects whose files have their pieces read (a git diff each): only once the view shows them. */
  private withPieces = new Set<string>();
  constructor(private projects: () => Project[]) { }

  refresh() { this.rows.clear(); this.withPieces.clear(); this.emitter.fire(); }
  /** The changed files (git status), without their pieces. */
  private changed(p: Project): UndoFile[] | null {
    if (!this.rows.has(p.root)) { this.rows.set(p.root, undoFiles(p.root)); }
    return this.rows.get(p.root)!;
  }
  /** The changed files with their pieces, read when the view shows them. */
  private rowsOf(p: Project): UndoFile[] | null {
    const rows = this.changed(p);
    if (rows && !this.withPieces.has(p.root)) {
      for (const f of rows) { if (f.kind === 'changed') { f.hunks = fileHunks(p.root, f.rel); } }
      this.withPieces.add(p.root);
    }
    return rows;
  }
  /** The badge: how many files changed - git status alone, without a diff per file (it runs at every reload). */
  count(): number { return this.projects().reduce((n, p) => n + (this.changed(p)?.length || 0), 0); }

  getChildren(n?: UndoNode): UndoNode[] {
    const ps = this.projects();
    if (!n) {
      if (ps.length === 1) { return this.filesOf(ps[0]); }
      return ps.map(project => ({ kind: 'project', project, files: this.rowsOf(project) || [] }) as UndoNode);
    }
    if (n.kind === 'project') { return this.filesOf(n.project); }
    if (n.kind === 'file') { return n.file.hunks.map(hunk => ({ kind: 'hunk', project: n.project, file: n.file, hunk }) as UndoNode); }
    return [];
  }
  private filesOf(project: Project): UndoNode[] {
    const rows = this.rowsOf(project);
    if (rows === null) { return [{ kind: 'none', text: 'Undo needs git: this project is not a git repository.' }]; }
    if (!rows.length) { return [{ kind: 'none', text: 'Nothing changed in openspec/ since the last commit.' }]; }
    return rows.map(file => ({ kind: 'file', project, file }) as UndoNode);
  }
  getTreeItem(n: UndoNode): vscode.TreeItem {
    const C = vscode.TreeItemCollapsibleState;
    if (n.kind === 'none') { const t = new vscode.TreeItem(n.text, C.None); t.iconPath = new vscode.ThemeIcon('info'); return t; }
    if (n.kind === 'project') { const t = new vscode.TreeItem(n.project.name, C.Expanded); t.description = `${n.files.length}`; return t; }
    if (n.kind === 'file') {
      const f = n.file;
      // As the source control view has it: the file's name (a spec: with its capability), then where it is.
      const parts = f.rel.replace(/^.*?openspec\//, '').split('/');
      const name = parts.slice(parts[parts.length - 1] === 'spec.md' && parts.length > 1 ? -2 : -1).join('/');
      const dir = parts.slice(0, parts.length - name.split('/').length).join('/');
      const t = new vscode.TreeItem(name, f.hunks.length ? C.Expanded : C.None);
      t.description = [dir, f.kind === 'changed' ? (f.hunks.length ? `${f.hunks.length} piece${f.hunks.length === 1 ? '' : 's'}` : 'line endings only') : f.kind].filter(x => x).join(' · ');
      t.iconPath = f.kind === 'new' ? new vscode.ThemeIcon('diff-added', new vscode.ThemeColor('gitDecoration.untrackedResourceForeground'))
        : f.kind === 'deleted' ? new vscode.ThemeIcon('diff-removed', new vscode.ThemeColor('gitDecoration.deletedResourceForeground'))
          : new vscode.ThemeIcon('diff-modified', new vscode.ThemeColor('gitDecoration.modifiedResourceForeground'));
      t.contextValue = 'undoFile';
      t.command = { command: 'lazyspec.undoShow', title: 'Show', arguments: [n] };
      t.tooltip = `${f.rel}\n` + (f.kind === 'new' ? 'New since the last commit (undo: deleted)' : f.kind === 'deleted' ? 'Deleted since the last commit (undo: back as committed)' : 'Changed since the last commit (undo: back as committed)');
      return t;
    }
    const s = hunkSummary(n.hunk);
    const t = new vscode.TreeItem(s.text || '(blank lines)', C.None);
    t.description = [s.minus ? `-${s.minus}` : '', s.plus ? `+${s.plus}` : ''].filter(x => x).join(' ');
    t.iconPath = new vscode.ThemeIcon(s.plus && s.minus ? 'diff-modified' : s.plus ? 'diff-added' : 'diff-removed');
    t.tooltip = new vscode.MarkdownString('```diff\n' + n.hunk.lines.slice(0, 30).join('\n') + '\n```');
    t.contextValue = 'undoHunk';
    t.command = { command: 'lazyspec.undoShow', title: 'Show', arguments: [n] };
    return t;
  }
}

/** A file's or a piece's diff against the last commit. */
export async function showUndo(n: UndoNode) {
  if (n.kind !== 'file' && n.kind !== 'hunk') { return; }
  const f = n.file;
  const file = path.join(n.project.root, f.rel);
  if (f.kind === 'new') { await vscode.window.showTextDocument(vscode.Uri.file(file)); return; }
  if (f.kind === 'deleted') { await vscode.window.showTextDocument(HeadContent.uri(n.project.root, f.rel)); return; }
  const line = n.kind === 'hunk' ? Math.max(0, n.hunk.newStart - 1) : 0;
  await vscode.commands.executeCommand('vscode.diff', HeadContent.uri(n.project.root, f.rel), vscode.Uri.file(file), `${path.basename(f.rel)} (last commit ↔ now)`, { selection: new vscode.Range(line, 0, line, 0), preview: true });
}
/** Undone, asked first. */
export async function undo(n: UndoNode): Promise<boolean> {
  if (n.kind !== 'file' && n.kind !== 'hunk') { return false; }
  const text = n.kind === 'hunk' ? `Undo this piece of ${path.basename(n.file.rel)}?` : n.file.kind === 'new' ? `Delete the new file ${n.file.rel}?` : `Put ${n.file.rel} back as it was committed (all its changes undone)?`;
  const ok = await vscode.window.showWarningMessage(text, { modal: true }, n.kind === 'hunk' ? 'Undo' : n.file.kind === 'new' ? 'Delete' : 'Put Back');
  if (!ok) { return false; }
  try {
    if (n.kind === 'hunk') { undoHunk(n.project.root, n.hunk); } else { undoFile(n.project.root, n.file); }
  } catch (e) { void vscode.window.showErrorMessage(`Not undone: ${(e as Error).message}`); return false; }
  await offerSyncRecords(n.project, [n.file.rel]);
  return true;
}
/** Several rows undone together (asked once): whole files, and the pieces of the others. */
export async function undoNodes(nodes: UndoNode[]): Promise<boolean> {
  const rows = nodes.filter((n): n is Extract<UndoNode, { kind: 'file' | 'hunk' }> => n.kind === 'file' || n.kind === 'hunk');
  if (rows.length <= 1) { return rows.length ? undo(rows[0]) : false; }
  const files = rows.filter(n => n.kind === 'file');
  const pieces = rows.filter(n => n.kind === 'hunk' && !files.some(f => f.project === n.project && f.file.rel === n.file.rel));
  const what = [files.length ? `${files.length} file${files.length === 1 ? '' : 's'} back as committed (new ones deleted)` : '', pieces.length ? `${pieces.length} piece${pieces.length === 1 ? '' : 's'}` : ''].filter(x => x).join(' and ');
  const ok = await vscode.window.showWarningMessage(`Undo ${what}?`, { modal: true }, 'Undo');
  if (!ok) { return false; }
  const errors: string[] = [];
  for (const project of new Set(rows.map(n => n.project))) {
    const mine = rows.filter(n => n.project === project);
    errors.push(...undoMany(project.root, mine.filter(n => n.kind === 'file').map(n => n.file), mine.flatMap(n => (n.kind === 'hunk' ? [n.hunk] : []))));
  }
  if (errors.length) { void vscode.window.showErrorMessage(`Not all undone: ${errors.join('; ')}`); }
  for (const project of new Set(rows.map(n => n.project))) { await offerSyncRecords(project, rows.filter(n => n.project === project).map(n => n.file.rel)); }
  return true;
}
/** Every file of openspec/ back as committed, new ones deleted, and the changes' out-of-date records too (asked once). */
export async function undoAll(project: Project): Promise<boolean> {
  const rows = undoRows(project.root);
  if (rows === null) { void vscode.window.showInformationMessage('Undo needs git: this project is not a git repository.'); return false; }
  const records = changedSyncRecords(project.root);
  if (!rows.length && !records.length) { void vscode.window.showInformationMessage('Nothing changed in openspec/ since the last commit.'); return false; }
  const ok = await vscode.window.showWarningMessage(`Undo everything in openspec/ since the last commit? ${rows.length} file${rows.length === 1 ? '' : 's'}${records.length ? `, and ${records.length} change${records.length === 1 ? '\'s' : 's\''} out-of-date record${records.length === 1 ? '' : 's'}` : ''}.`, { modal: true, detail: 'Changed files go back as committed, new ones are deleted. Only a commit keeps work from this.' }, 'Undo All');
  if (!ok) { return false; }
  const errors = undoMany(project.root, rows, []);
  for (const r of changedSyncRecords(project.root)) { try { undoSyncRecord(project.root, r); } catch (e) { errors.push((e as Error).message); } }
  if (errors.length) { void vscode.window.showErrorMessage(`Not all undone: ${errors.join('; ')}`); }
  return true;
}
/** After an undo in a change: its out-of-date record changed since the last commit too (a sync, or marked as in
 *  sync)? Then offer it back, so what is out of date shows again. */
async function offerSyncRecords(project: Project, rels: string[]) {
  const records = changedSyncRecords(project.root, rels);
  if (!records.length) { return; }
  const names = records.map(r => r.split('/')[2]).join(', ');
  const ok = await vscode.window.showInformationMessage(`${names}: marked as in sync since the last commit. Put the out-of-date record back too, so what is out of date shows again?`, 'Put It Back', 'Keep It');
  if (ok !== 'Put It Back') { return; }
  for (const r of records) { try { undoSyncRecord(project.root, r); } catch (e) { void vscode.window.showErrorMessage(`Not undone: ${(e as Error).message}`); } }
}
