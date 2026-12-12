// Link targets for the hover card and broken-link marks: describe one href, and list local hrefs whose file is missing.
// Read-only: never writes files, never fetches web links.
import * as vscode from 'vscode';
import { posix } from 'node:path';
import type { LinkInfo, PageRef } from '../protocol';
import { firstHeading, firstSnippet, suggest } from '../shared/linkText';
import { linkDestination } from '../shared/linkDestination';
import { listPages } from './links';
import { resolveLinkFile } from './linkFiles';
import { exists, inWorkspace, inside } from './workspace';
import { readPrefix } from './resourcePaths';
import { fileRoots, scopedTarget } from './trust';

const MAX_CHECK = 500;
const MAX_READ = 16384;
function linkFile(href: string, dir: vscode.Uri) {
  const destination = linkDestination(href);
  if (destination?.kind === 'path' || destination?.kind === 'file') return resolveLinkFile(destination, dir);
}

export async function linkInfo(href: string, document: vscode.TextDocument): Promise<LinkInfo> {
  if (typeof href !== 'string') return { kind: 'file', href: '', exists: false };
  if (/^mailto:/i.test(href)) return { kind: 'mail', href, exists: true, title: href.replace(/^mailto:/i, '').split('?')[0] };
  if (href.startsWith('#')) return { kind: 'anchor', href, exists: true, title: href.slice(1) };
  if (linkDestination(href)?.kind === 'external') {
    let host = href;
    try { host = new URL(href).host || href; } catch { /* keep the raw text */ }
    return { kind: 'web', href, exists: true, title: host, detail: href };
  }
  const docDir = vscode.Uri.joinPath(document.uri, '..');
  const target = linkFile(href, docDir);
  if (!target) return { kind: 'file', href, exists: true, detail: href };
  const detail = vscode.workspace.asRelativePath(target, (vscode.workspace.workspaceFolders?.length ?? 0) > 1);
  const isPage = /\.(md|markdown)$/i.test(target.path);
  const name = posix.basename(target.path);
  if (!(await exists(target))) {
    const base = name.replace(/\.[^.]+$/, '');
    let suggestions: PageRef[] = [];
    try { suggestions = suggest(base, await listPages(document.uri, docDir)); } catch { /* the card still works without suggestions */ }
    return { kind: isPage ? 'page' : 'file', href, exists: false, detail, ...(suggestions.length ? { suggestions } : {}) };
  }
  if (!isPage) return { kind: 'file', href, exists: true, title: name, detail };
  // only read pages in the workspace or beside the document; anything else is described by name only
  if ((!inWorkspace(target) && !inside(target, docDir)) || !await scopedTarget(target, docDir)) return { kind: 'page', href, exists: true, title: name.replace(/\.(md|markdown)$/i, ''), detail };
  let title = name.replace(/\.(md|markdown)$/i, '');
  let snippet: string | undefined;
  try {
    const data = target.scheme === 'file' ? await readPrefix(target.fsPath, fileRoots(docDir), MAX_READ)
      : (await vscode.workspace.fs.readFile(target)).subarray(0, MAX_READ);
    if (!data) return { kind: 'page', href, exists: true, title, detail };
    const text = Buffer.from(data).toString('utf8');
    title = firstHeading(text) ?? title;
    snippet = firstSnippet(text);
  } catch { /* unreadable: file name only */ }
  return { kind: 'page', href, exists: true, title, detail, ...(snippet ? { snippet } : {}) };
}

/** Of these link targets, the local ones whose file does not exist. Web, mail and anchor links are never checked. */
export async function checkLinks(hrefs: string[], document: vscode.TextDocument): Promise<string[]> {
  const docDir = vscode.Uri.joinPath(document.uri, '..');
  const list = (Array.isArray(hrefs) ? hrefs : []).filter((h) => typeof h === 'string').slice(0, MAX_CHECK);
  const missing = await Promise.all(list.map(async (h) => {
    const t = linkFile(h, docDir);
    return t && !(await exists(t)) ? h : undefined;
  }));
  return missing.filter((h): h is string => h !== undefined);
}
