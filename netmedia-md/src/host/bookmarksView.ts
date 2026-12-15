// Sidebar tree, badge and actions for project annotations.
import { posix } from 'node:path';
import * as vscode from 'vscode';
import { annotationCanResolve, ANNOTATION_TYPES, type AnnotationType, type BookmarkAnchor, type BookmarkItem } from '../protocol';
import { MD_GLOB, pathKey } from './workspace';
import { inspectAnnotationFile } from './bookmarksSourceStat';
import { annotationQuote, type AnnotationFile } from './bookmarksReport';

const VIEW = 'mdEditor.annotations';
const appearance = {
  bookmark: ['Bookmarks', 'bookmark', 'focusBorder'],
  comment: ['Comments', 'comment', 'charts.yellow'],
  todo: ['Todos', 'checklist', 'charts.orange'],
  bug: ['Bugs', 'bug', 'charts.red'],
  question: ['Questions', 'question', 'descriptionForeground'],
  draft: ['Drafts', 'edit', 'charts.purple'],
  check: ['Checks', 'check', 'charts.blue'],
  note: ['Notes', 'note', 'descriptionForeground'],
  suggestion: ['Suggestions', 'edit', 'charts.green'],
} as const satisfies Record<AnnotationType, readonly [string, string, string]>;

type OpenAction = 'jump' | 'edit' | 'setType' | 'reattach';
export type SuggestionAction = 'preview' | 'apply' | 'discard';
export interface AnnotationViewApi {
  files(): readonly AnnotationFile[];
  sourceFilesChanged?(created?: vscode.Uri): void;
  projectFile?(file: AnnotationFile, size: number): Promise<AnnotationFile>;
  open(uri: vscode.Uri, id: string, action: OpenAction): Promise<void>;
  sidecar(uri: vscode.Uri, id: string): Promise<vscode.Uri | undefined>;
  remove(uri: vscode.Uri, id: string): Promise<void>;
  reviewSuggestion(uri: vscode.Uri, id: string, action: SuggestionAction): Promise<void>;
  setStatus(uri: vscode.Uri, id: string, status: 'open' | 'resolved'): Promise<void>;
  refresh(): Promise<void>;
  showResolved(show: boolean): void;
}

export function annotationFiles(anchors: Iterable<{ source: string; uri: vscode.Uri; anchor: BookmarkAnchor }>): AnnotationFile[] {
  const files = new Map<string, { uri: vscode.Uri; anchors: BookmarkAnchor[] }>();
  for (const { source, uri, anchor } of anchors) {
    const file = files.get(source) ?? { uri, anchors: [] };
    file.anchors.push(anchor);
    files.set(source, file);
  }
  return [...files.values()];
}

export function bookmarkPicks(items: readonly BookmarkItem[]) {
  return [...items].sort((a, b) => a.index - b.index || a.offset - b.offset).map(item => ({
    id: item.id, label: item.name || item.path || 'Document',
    description: item.name ? [item.path, item.preview].filter(Boolean).join(' · ') : item.preview,
  }));
}

type Row =
  | { kind: 'type'; type: AnnotationType; children: Row[]; count: number }
  | FolderRow
  | { kind: 'file'; uri: vscode.Uri; sourceStatus?: AnnotationFile['sourceStatus']; label: string; group?: AnnotationType; children: Row[] }
  | { kind: 'annotation'; uri: vscode.Uri; sourceStatus?: AnnotationFile['sourceStatus']; anchor: BookmarkAnchor };

type FileRow = Extract<Row, { kind: 'file' }>;
type PathRow = FolderRow | FileRow;
type FolderRow = {
  kind: 'folder'; uri: vscode.Uri; id: string; label: string; workspaceRoot: boolean;
  children: PathRow[]; count: number; expanded: boolean;
};
type AnnotationRow = Extract<Row, { kind: 'annotation' }>;
type Filter = AnnotationType | 'all';
type InspectedFile = Awaited<ReturnType<typeof inspectAnnotationFile>>;
const fileLabel = (uri: vscode.Uri) => vscode.workspace.asRelativePath(uri, (vscode.workspace.workspaceFolders?.length ?? 0) > 1);
const sortedAnchors = (a: BookmarkAnchor, b: BookmarkAnchor) => a.index - b.index || a.offset - b.offset || a.id.localeCompare(b.id);
const pathOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'accent' });

function folderTree(files: FileRow[], compact: boolean): PathRow[] {
  const roots: PathRow[] = [];
  const folders = new Map<string, FolderRow>();
  const multiRoot = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  for (const file of files) {
    let children = roots;
    const addFolder = (uri: vscode.Uri, label: string, workspaceRoot = false) => {
      const id = JSON.stringify(['folder', file.group, uri.toString()]);
      let folder = folders.get(id);
      if (!folder) {
        folder = { kind: 'folder', uri, id, label, workspaceRoot, children: [], count: 0, expanded: false };
        folders.set(id, folder);
        children.push(folder);
      }
      folder.count += file.children.length;
      children = folder.children;
    };
    const workspace = vscode.workspace.getWorkspaceFolder(file.uri);
    if (workspace) {
      if (multiRoot) addFolder(workspace.uri, workspace.name, true);
      let uri = workspace.uri;
      // Uri paths use forward slashes on every platform.
      const relative = file.uri.path.slice(uri.path.replace(/\/$/, '').length + 1);
      for (const part of relative.split('/').slice(0, -1)) {
        uri = vscode.Uri.joinPath(uri, part);
        addFolder(uri, part);
      }
    }
    children.push(file);
  }
  function arrange(rows: PathRow[], depth: number): void {
    rows.sort((a, b) => a.kind === b.kind
      ? pathOrder.compare(a.label, b.label) || a.label.localeCompare(b.label) || a.uri.toString().localeCompare(b.uri.toString())
      : a.kind === 'folder' ? -1 : 1);
    for (const row of rows) {
      if (row.kind !== 'folder') continue;
      row.expanded = depth === 0 || row.count < 10;
      while (compact && !row.workspaceRoot && row.children.length === 1 && row.children[0].kind === 'folder') {
        const [child] = row.children;
        // Keep the first folder's id when filtering changes where the chain ends.
        row.label += '/' + child.label;
        row.uri = child.uri;
        row.children = child.children;
      }
      arrange(row.children, depth + 1);
    }
  }
  arrange(roots, 0);
  return roots;
}

function roots(files: readonly AnnotationFile[], byFile: boolean, filter: Filter, showResolved: boolean, showApplied: boolean): Row[] {
  const compact = vscode.workspace.getConfiguration('explorer').get('compactFolders', true);
  const groups = new Map<AnnotationType, FileRow[]>();
  const fileRows: FileRow[] = [];
  for (const { uri, anchors, sourceStatus } of files) {
    const rows = new Map<AnnotationType | undefined, FileRow>();
    for (const anchor of [...anchors].sort(sortedAnchors)) {
      const type = anchor.type ?? 'bookmark';
      if ((filter !== 'all' && filter !== type) || (!showResolved && anchor.status === 'resolved')) continue;
      if (anchor.status === 'discarded' || (!showApplied && anchor.status === 'applied')) continue;
      const group = byFile ? undefined : type;
      let file = rows.get(group);
      if (!file) {
        file = { kind: 'file', group, uri, sourceStatus, label: posix.basename(uri.path), children: [] };
        rows.set(group, file);
        if (group) {
          const grouped = groups.get(group) ?? [];
          grouped.push(file);
          groups.set(group, grouped);
        } else fileRows.push(file);
      }
      file.children.push({ kind: 'annotation', uri, sourceStatus, anchor });
    }
  }
  if (byFile) return folderTree(fileRows, compact);
  return ANNOTATION_TYPES.flatMap(type => {
    const group = groups.get(type);
    return group ? [{ kind: 'type' as const, type, children: folderTree(group, compact), count: group.reduce((n, file) => n + file.children.length, 0) }] : [];
  });
}

function icon(type: AnnotationType, dim = false) {
  const [, glyph, color] = appearance[type];
  return new vscode.ThemeIcon(glyph, new vscode.ThemeColor(dim ? 'disabledForeground' : color));
}

export class AnnotationsTree implements vscode.TreeDataProvider<Row>, vscode.Disposable {
  private readonly changes = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changes.event;
  byFile = false;
  showResolved = false;
  showApplied = false;
  filter: Filter = 'all';
  private inspected?: Promise<InspectedFile[]>;
  private files?: Promise<AnnotationFile[]>;

  constructor(private readonly api: AnnotationViewApi) {}

  changed(invalidateFiles = true) {
    if (invalidateFiles) {
      this.inspected = undefined;
      this.files = undefined;
    }
    this.changes.fire();
  }

  inspectedFiles(): Promise<InspectedFile[]> {
    this.inspected ??= Promise.all(this.api.files().filter(file => file.anchors.length).map(inspectAnnotationFile));
    return this.inspected;
  }

  sourceFiles(): Promise<AnnotationFile[]> {
    this.files ??= this.inspectedFiles().then(files => Promise.all(files.map(async ({ file, size }) => {
      if (size === undefined || !this.api.projectFile) return file;
      try { return await this.api.projectFile(file, size); }
      catch { return file; }
    })));
    return this.files;
  }

  async getChildren(parent?: Row): Promise<Row[]> {
    if (parent) return 'children' in parent ? parent.children : [];
    return roots(await this.sourceFiles(), this.byFile, this.filter, this.showResolved, this.showApplied);
  }

  getTreeItem(row: Row): vscode.TreeItem {
    const item = new vscode.TreeItem('', 'children' in row ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None);
    switch (row.kind) {
      case 'type':
        item.id = 'type:' + row.type;
        item.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        item.label = appearance[row.type][0];
        item.description = String(row.count);
        item.iconPath = icon(row.type);
        break;
      case 'folder':
        item.id = row.id;
        item.label = row.label;
        item.resourceUri = row.uri;
        item.iconPath = vscode.ThemeIcon.Folder;
        item.description = String(row.count);
        if (row.expanded) item.collapsibleState = vscode.TreeItemCollapsibleState.Expanded;
        break;
      case 'file':
        item.id = JSON.stringify(['file', row.group, row.uri.toString()]);
        item.contextValue = 'annotationFile';
        item.label = row.label;
        item.tooltip = fileLabel(row.uri);
        item.resourceUri = row.uri;
        item.iconPath = vscode.ThemeIcon.File;
        item.description = [row.sourceStatus, row.children.length].filter(Boolean).join(' · ');
        break;
      case 'annotation': {
        const { anchor } = row;
        const type = anchor.type ?? 'bookmark';
        const resolved = anchor.status === 'resolved';
        const applied = anchor.status === 'applied';
        const stale = anchor.suggestion?.stale;
        const quote = annotationQuote(anchor) || anchor.preview;
        const status = annotationCanResolve(type) ? (resolved ? '.resolved' : '.open') : '';
        item.id = JSON.stringify(['annotation', row.uri.toString(), anchor.id]);
        if (row.sourceStatus) item.contextValue = type === 'suggestion' ? 'suggestion.unavailable' : 'annotation.unavailable';
        else if (type === 'suggestion') item.contextValue = applied ? 'suggestion.applied' : stale ? 'suggestion.stale' : 'suggestion.open';
        else item.contextValue = 'annotation' + status + (anchor.detached ? '.detached' : '');
        const lostQuote = (row.sourceStatus || anchor.detached) && quote;
        item.label = anchor.name || lostQuote || anchor.preview || appearance[type][0].slice(0, -1);
        const detail = lostQuote !== item.label && lostQuote;
        item.description = [row.sourceStatus, anchor.detached && 'Detached', detail, stale && 'Stale', applied && 'Applied',
          resolved && 'Resolved', anchor.section].filter(Boolean).join(' · ');
        const replies = anchor.replies?.map(reply => reply.author + ' · ' + reply.text) ?? [];
        item.tooltip = [item.label, anchor.suggestion?.author, anchor.section, detail, anchor.note, ...replies].filter(Boolean).join('\n\n');
        item.iconPath = icon(type, !!row.sourceStatus || anchor.detached || resolved || applied);
        if (!row.sourceStatus && !applied && !anchor.detached) item.command = type === 'suggestion'
          ? { command: VIEW + '.openSuggestion', title: 'Go to Suggestion', arguments: [row] }
          : { command: VIEW + '.open', title: 'Go to Annotation', arguments: [row] };
        break;
      }
    }
    return item;
  }

  dispose() { this.changes.dispose(); }
}

export function setupAnnotationsView(context: vscode.ExtensionContext, api: AnnotationViewApi, ready: () => Promise<unknown>) {
  const tree = new AnnotationsTree(api);
  const view = vscode.window.createTreeView(VIEW, { treeDataProvider: tree, showCollapseAll: true });
  let badgeRevision = 0;
  async function updateBadge() {
    const revision = ++badgeRevision;
    const files = await tree.inspectedFiles();
    if (revision !== badgeRevision) return;
    let value = 0;
    for (const { file: { uri, anchors } } of files) {
      if (!vscode.workspace.getWorkspaceFolder(uri)) continue;
      value += anchors.filter(anchor => (anchor.status ?? 'open') === 'open').length;
    }
    view.badge = value ? { value, tooltip: `${value} open annotations` } : undefined;
  }
  const changed = () => {
    tree.changed();
    void updateBadge();
  };
  queueMicrotask(() => { if (!badgeRevision) void updateBadge(); });
  const sources = vscode.workspace.createFileSystemWatcher(MD_GLOB);
  const sourceChanged = (uri: vscode.Uri, created = false) => {
    api.sourceFilesChanged?.(created ? uri : undefined);
    if (api.files().some(file => pathKey(file.uri) === pathKey(uri))) changed();
  };
  context.subscriptions.push({ dispose: () => { badgeRevision++; } }, tree, view, sources,
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('explorer.compactFolders')) tree.changed(false);
    }),
    sources.onDidCreate(uri => sourceChanged(uri, true)), sources.onDidDelete(uri => sourceChanged(uri)));
  if (sources.onDidChange) context.subscriptions.push(sources.onDidChange(uri => {
    if (api.files().some(file => pathKey(file.uri) === pathKey(uri) && file.anchors.some(anchor =>
      anchor.detached || (view.visible && anchor.suggestion && anchor.status !== 'applied' && anchor.status !== 'discarded')))) tree.changed();
  }));
  const command = (suffix: string, handler: (row?: Row) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(VIEW + '.' + suffix, handler));
  const current = (row: Row | undefined) => {
    if (row?.kind !== 'annotation') return;
    const file = api.files().find(file => file.uri.toString() === row.uri.toString());
    const anchor = file?.anchors.find(anchor => anchor.id === row.anchor.id);
    if (file && anchor) return { uri: file.uri, anchor };
  };
  function rowCommand(name: string, title: string, eligible: (anchor: BookmarkAnchor) => boolean,
      run: (uri: vscode.Uri, id: string) => Promise<void>, needsSource = true) {
    command(name, async row => {
      if (row === undefined) {
        await ready();
        const picks = (await tree.sourceFiles()).filter(file => !needsSource || !file.sourceStatus).flatMap(({ uri, anchors, sourceStatus }) => [...anchors].sort(sortedAnchors)
          .filter(eligible).map(anchor => {
            const target: AnnotationRow = { kind: 'annotation', uri, anchor, sourceStatus };
            const item = tree.getTreeItem(target);
            const detail = typeof item.description === 'string' ? item.description : undefined;
            return { label: String(item.label), description: fileLabel(uri), detail, target };
          }));
        if (!picks.length) {
          void vscode.window.showInformationMessage('No matching annotations.');
          return;
        }
        row = (await vscode.window.showQuickPick(picks, { title, matchOnDescription: true, matchOnDetail: true }))?.target;
      }
      if (needsSource && row?.kind === 'annotation' && row.sourceStatus) return;
      const target = current(row);
      if (target && eligible(target.anchor)) await run(target.uri, target.anchor.id);
    });
  }
  const annotation = (anchor: BookmarkAnchor) => anchor.type !== 'suggestion';
  const pending = (anchor: BookmarkAnchor) => anchor.type === 'suggestion' &&
    anchor.status !== 'applied' && anchor.status !== 'discarded';
  const open = (action: OpenAction) => (uri: vscode.Uri, id: string) => api.open(uri, id, action);
  rowCommand('open', 'Go to Annotation', anchor => annotation(anchor) && !anchor.detached, open('jump'));
  rowCommand('rename', 'Rename Annotation', annotation, open('edit'));
  rowCommand('setType', 'Set Annotation Type', annotation, open('setType'));
  rowCommand('reattach', 'Re-attach Here', anchor => annotation(anchor) && !!anchor.detached, open('reattach'));
  rowCommand('openSuggestion', 'Go to Suggestion', pending, open('jump'));
  rowCommand('editSuggestion', 'Edit Suggestion', pending, open('edit'));
  for (const [action, title] of [
    ['preview', 'Preview Suggestion'], ['apply', 'Apply Suggestion'], ['discard', 'Discard Suggestion'],
  ] as const) {
    rowCommand(action + 'Suggestion', title, pending, (uri, id) => api.reviewSuggestion(uri, id, action));
  }
  rowCommand('revealFile', 'Open Annotation File', anchor => anchor.status !== 'discarded', async (uri, id) => {
    const sidecar = await api.sidecar(uri, id);
    if (sidecar) await vscode.commands.executeCommand('vscode.openWith', sidecar, 'default');
  }, false);
  rowCommand('remove', 'Remove Annotation', annotation, (uri, id) => api.remove(uri, id), false);
  for (const [name, title, status] of [
    ['resolve', 'Resolve Annotation', 'resolved'], ['reopen', 'Reopen Annotation', 'open'],
  ] as const) {
    rowCommand(name, title, anchor => annotationCanResolve(anchor.type) && (anchor.status ?? 'open') !== status,
      (uri, id) => api.setStatus(uri, id, status), false);
  }
  for (const byFile of [true, false]) command(byFile ? 'groupByFile' : 'groupByType', async () => {
    tree.byFile = byFile;
    tree.changed(false);
    await vscode.commands.executeCommand('setContext', VIEW + '.byFile', byFile);
  });
  for (const show of [true, false]) command(show ? 'showResolved' : 'hideResolved', async () => {
    tree.showResolved = show;
    api.showResolved(show);
    tree.changed(false);
    await vscode.commands.executeCommand('setContext', VIEW + '.showingResolved', show);
  });
  for (const show of [true, false]) command(show ? 'showApplied' : 'hideApplied', async () => {
    tree.showApplied = show;
    tree.changed(false);
    await vscode.commands.executeCommand('setContext', VIEW + '.showingApplied', show);
  });
  command('filter', async () => {
    const choices: { label: string; value: Filter }[] = [
      { label: 'All types', value: 'all' },
      ...ANNOTATION_TYPES.map(type => ({ label: appearance[type][0], value: type })),
    ];
    const pick = await vscode.window.showQuickPick(choices, { title: 'Filter Annotations by Type' });
    if (pick) {
      tree.filter = pick.value;
      view.description = pick.value === 'all' ? undefined : pick.label;
      tree.changed(false);
    }
  });
  command('refresh', async () => { await api.refresh(); changed(); });
  return { changed };
}
