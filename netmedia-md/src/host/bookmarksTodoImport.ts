// Discover Netmedia TODO stores, keep marks in their workspace, and import them read-only.
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import * as vscode from 'vscode';
import { MAX_BYTES, type BookmarkAnchor } from '../protocol';
import { readBoundedFile } from './resourcePaths';
import { type AnnotationProject, missing } from './bookmarksStorage';
import { parseTodoChecklist, parseTodoLegacy, TODO_KINDS, TODO_LEGACY_FILE, type TodoMark } from './bookmarksTodoFormat';

const markdown = /\.(?:md|markdown)$/i;
const limit = 5_000_000;
type Directory = { folder: string; root: string; private: boolean };
type LocalMark = { source: string; anchorId: string; mark: TodoMark };

function target(root: string, file: string, privateStore: boolean): string | undefined {
  let source: string;
  if (privateStore) {
    try { source = fileURLToPath(file); }
    catch { return; }
  } else {
    const relative = file.replace(/^(?:\.\/)+/, '');
    if (relative.split('/').some(part => !part || part === '..' || part === '.' || /[\\:\0]/.test(part))) return;
    source = path.join(root, relative);
  }
  const rel = path.relative(root, source);
  if (!rel || path.isAbsolute(rel) || rel === '..' || rel.startsWith('..' + path.sep) || rel.includes('\0')) return;
  return path.join(root, rel);
}

async function todoFiles({ folder, root, private: privateStore }: Directory) {
  const stat = await fs.lstat(folder).catch(e => { if (!missing(e)) throw e; });
  if (!stat?.isDirectory()) return [];
  const files = await fs.readdir(folder, { withFileTypes: true });
  const result: { mark: TodoMark; privateStore: boolean; legacy: boolean }[] = [];
  for (const file of files) {
    if (!file.isFile()) continue;
    const kind = TODO_KINDS.find(candidate => file.name === candidate + '.md');
    const legacy = TODO_LEGACY_FILE.test(file.name);
    if (!kind && !legacy) continue;
    const bytes = await readBoundedFile(path.join(folder, file.name), [root], legacy ? 300_000 : limit);
    if (!bytes) {
      if ((await fs.stat(path.join(folder, file.name))).size === 0) continue;
      throw Error('A Netmedia TODO storage file could not be read in full.');
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    if (kind) {
      for (const mark of parseTodoChecklist(kind, text)) result.push({ mark, privateStore, legacy: false });
    } else {
      const mark = parseTodoLegacy(file.name, text);
      if (mark) result.push({ mark, privateStore, legacy: true });
    }
  }
  return result;
}

function identity(root: string, source: string, mark: TodoMark) {
  // A legacy copy may have been migrated already. Match the note as TODO wrote it to a checklist.
  const text = mark.note.replace(/[\r\n]+/g, ' ').replaceAll(' · "', ' ·"').trim();
  const chars = [...text];
  const note = chars.length > 2000 ? chars.slice(0, 1999).join('').trimEnd() + '…' : text;
  const file = path.relative(root, source).split(path.sep).join('/');
  return 'todo-' + createHash('sha256').update(JSON.stringify([file, mark.kind, mark.quote, mark.line, note])).digest('hex').slice(0, 48);
}

export async function collectTodoMarks(root: string, privateFolder: string, owns: (source: string) => boolean = () => true) {
  const directories = ['.todo', '.todo.netmedia'].map(dir => ({ folder: path.join(root, dir), root, private: false }));
  directories.push({ folder: privateFolder, root: path.dirname(privateFolder), private: true });
  const records = (await Promise.all(directories.map(todoFiles))).flat();
  records.sort((a, b) => Number(a.legacy) - Number(b.legacy) || Number(a.privateStore) - Number(b.privateStore));
  const marks: LocalMark[] = [];
  let skipped = 0;
  const skippedFiles = new Set<string>();
  const seen = new Set<string>();
  for (const { mark, privateStore } of records) {
    const source = target(root, mark.file, privateStore);
    if (!source || !owns(source)) continue;
    const anchorId = identity(root, source, mark);
    if (seen.has(anchorId)) continue;
    seen.add(anchorId);
    if (markdown.test(source)) marks.push({ source, mark, anchorId });
    else { skipped++; skippedFiles.add(source); }
  }
  return { marks, skipped, skippedFiles: skippedFiles.size };
}

export async function annotationSource(uri: vscode.Uri, root: string): Promise<string | undefined> {
  const open = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.toString());
  if (open) return open.getText().slice(0, MAX_BYTES + 1);
  const bytes = await readBoundedFile(uri.fsPath, [root], MAX_BYTES).catch(e => { if (!missing(e)) throw e; });
  return bytes ? vscode.workspace.decode(bytes, { uri }) : undefined;
}

export async function importNetmediaTodo(project: AnnotationProject, privateFolder: string, owns: (source: string) => boolean, automatic: boolean) {
  if (automatic && await project.todoImportRecorded()) return;
  const { marks, skipped, skippedFiles } = await collectTodoMarks(project.root, privateFolder, owns);
  if (automatic && !marks.length && !skipped) return;
  const entries: { source: string; anchor: BookmarkAnchor }[] = [];
  if (marks.length) {
    const { annotationProjection, todoAnchor } = await import('./bookmarksProjection');
    const bySource = new Map<string, LocalMark[]>();
    for (const item of marks) {
      const group = bySource.get(item.source) ?? [];
      group.push(item);
      bySource.set(item.source, group);
    }
    for (const [source, group] of bySource) {
      const text = await annotationSource(vscode.Uri.file(source), project.root);
      const projection = text !== undefined && text.length <= MAX_BYTES ? await annotationProjection(text) : undefined;
      for (const { anchorId, mark } of group) {
        const anchor = projection ? projection.importMark(anchorId, mark) : todoAnchor(anchorId, mark);
        entries.push({ source, anchor });
      }
    }
  }
  const result = await project.importTodo(entries);
  return { ...result, skipped, skippedFiles };
}
