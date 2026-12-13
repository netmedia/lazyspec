// Read-only backlinks, with an mtime cache for workspace markdown references and excerpts.
import * as vscode from 'vscode';
import { posix } from 'node:path';
import type { Backlink } from '../protocol';
import { linkLine } from '../shared/backlinkSnippet';
import { resolveRefs } from '../shared/imageRefs';
import { key, markdownFiles, scanRoots, workspaceRoots } from './workspace';

const MAX = 50;
const FILE_CONCURRENCY = 16;
const MAX_CACHED_FILES = 10_000;

interface IndexedFile {
  text: string;
  refs: ReturnType<typeof resolveRefs>;
}

const diskCache = new Map<string, IndexedFile & { mtime: number }>();
let cachedRoots: string | undefined;
let scanQueue = Promise.resolve();

async function indexFile(uri: vscode.Uri, roots: string[], open: vscode.TextDocument | undefined): Promise<IndexedFile | undefined> {
  const index = (text: string) => ({ text, refs: resolveRefs(text, vscode.Uri.joinPath(uri, '..').path, roots) });
  if (open) return index(open.getText());

  const id = key(uri);
  const stat = await Promise.resolve(vscode.workspace.fs.stat(uri)).catch(() => undefined);
  const cached = diskCache.get(id);
  diskCache.delete(id);
  if (cached && stat?.mtime === cached.mtime) {
    diskCache.set(id, cached);
    return cached;
  }

  const bytes = await Promise.resolve(vscode.workspace.fs.readFile(uri)).catch(() => undefined);
  if (!bytes) return;
  const entry = index(Buffer.from(bytes).toString('utf8'));
  if (stat) {
    diskCache.set(id, { ...entry, mtime: stat.mtime });
    if (diskCache.size > MAX_CACHED_FILES) {
      const oldest = diskCache.keys().next().value;
      if (oldest !== undefined) diskCache.delete(oldest);
    }
  }
  return entry;
}

async function findBacklinks(document: vscode.TextDocument): Promise<Backlink[]> {
  const docDir = vscode.Uri.joinPath(document.uri, '..');
  const target = key(document.uri);
  const files = (await markdownFiles(scanRoots(docDir))).filter((f) => key(f) !== target);
  const roots = workspaceRoots();
  const rootsKey = JSON.stringify(roots);
  if (rootsKey !== cachedRoots) {
    diskCache.clear();
    cachedRoots = rootsKey;
  }
  const open = new Map(vscode.workspace.textDocuments.map((doc) => [key(doc.uri), doc]));
  const multi = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  const match = async (uri: vscode.Uri): Promise<Backlink | undefined> => {
    const entry = await indexFile(uri, roots, open.get(key(uri)));
    if (!entry?.refs.refersNonImage(document.uri.path)) return;
    const { text } = entry;
    const h = /^#[ \t]+(.+?)[ \t#]*$/m.exec(text);
    return {
      title: h?.[1].trim() || posix.basename(uri.path).replace(/\.(md|markdown)$/i, ''),
      detail: vscode.workspace.asRelativePath(uri, multi),
      href: posix.relative(docDir.path, uri.path).split('/').map((s) => (s === '..' ? s : encodeURIComponent(s))).join('/'),
      snippet: linkLine(text, posix.dirname(uri.path), document.uri.path),
    };
  };
  const out: Backlink[] = [];
  for (let i = 0; i < files.length; i += FILE_CONCURRENCY) {
    const batch = await Promise.all(files.slice(i, i + FILE_CONCURRENCY).map(match));
    for (const hit of batch) if (hit) out.push(hit);
  }
  return out.sort((a, b) => a.detail.localeCompare(b.detail)).slice(0, MAX);
}

export function backlinks(document: vscode.TextDocument): Promise<Backlink[]> {
  // Keep the I/O limit shared across editors and avoid overlapping writes to the cache.
  const result = scanQueue.then(() => findBacklinks(document));
  scanQueue = result.then(() => {}, () => {});
  return result;
}
