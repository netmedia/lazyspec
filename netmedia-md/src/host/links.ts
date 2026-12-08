// Links from the webview: resolve a markdown link target to a local file, open links (http(s)/mailto/local only),
// and list the workspace's markdown files for "Link to page".
import * as vscode from 'vscode';
import { posix } from 'node:path';
import { isUnsafeLocalPath } from '../shared/localPath';
import { scopedTarget } from './trust';
import type { LinkTarget, PageRef } from '../protocol';
import { EXCLUDE, IMAGE_EXTS, key, markdownFiles, scanRoots } from './workspace';

const isMarkdownPath = (p: string) => /\.(md|markdown)$/i.test(p);

/** Markdown files for "Link to page" and link suggestions (the workspace, plus the document's folder when it lives outside it),
 *  hrefs relative to the current document. */
export async function listPages(current: vscode.Uri, docDir: vscode.Uri): Promise<PageRef[]> {
  const files = (await markdownFiles(scanRoots(docDir))).slice(0, 500);
  return files
    .filter((f) => f.toString() !== current.toString())
    .map((f) => ({
      title: posix.basename(f.path).replace(/\.(md|markdown)$/i, ''),
      detail: vscode.workspace.asRelativePath(f, (vscode.workspace.workspaceFolders?.length ?? 0) > 1),
      href: posix.relative(docDir.path, f.path).split('/').map((seg) => (seg === '..' ? seg : encodeURIComponent(seg))).join('/'),
    }))
    .sort((a, b) => a.detail.localeCompare(b.detail));
}

/** Every project file for the link box (the workspace, plus the document's folder when it lives outside it), hrefs relative to
 *  the current document: markdown pages first, then images, then other files; each group by path. */
export async function listLinkTargets(current: vscode.Uri, docDir: vscode.Uri): Promise<LinkTarget[]> {
  const roots = scanRoots(docDir);
  const found = roots
    ? (await Promise.all(roots.map((r) => vscode.workspace.findFiles(new vscode.RelativePattern(r, '**/*'), EXCLUDE, 5000)))).flat()
    : await vscode.workspace.findFiles('**/*', EXCLUDE, 5000);
  const seen = new Set<string>([key(current)]);
  const rank = { page: 0, image: 1, file: 2 } as const;
  const multi = (vscode.workspace.workspaceFolders?.length ?? 0) > 1;
  return found
    .filter((f) => !seen.has(key(f)) && !!seen.add(key(f)) && !/(^|\/)\.(DS_Store|git)(\/|$)/.test(f.path))
    .map((f): LinkTarget => {
      const name = posix.basename(f.path);
      const ext = posix.extname(name).slice(1).toLowerCase();
      const kind = isMarkdownPath(name) ? 'page' : IMAGE_EXTS.includes(ext) ? 'image' : 'file';
      return {
        kind,
        title: kind === 'page' ? name.replace(/\.(md|markdown)$/i, '') : name,
        detail: vscode.workspace.asRelativePath(f, multi),
        href: posix.relative(docDir.path, f.path).split('/').map((seg) => (seg === '..' ? seg : encodeURIComponent(seg))).join('/'),
      };
    })
    .sort((a, b) => rank[a.kind] - rank[b.kind] || a.detail.localeCompare(b.detail));
}

export async function openLink(href: string, docDir: vscode.Uri) {
  if (typeof href !== 'string' || !href) return;
  if (/^(https?|mailto):/i.test(href)) {
    await vscode.env.openExternal(vscode.Uri.parse(href));
    return;
  }
  const target = localTarget(href, docDir);
  if (!target || !vscode.workspace.isTrusted && !await scopedTarget(target, docDir)) return;
  await vscode.commands.executeCommand('vscode.open', target);
}

/** A local link target as written in markdown → file URI (relative to `dir`). Any scheme (command:, vscode:, file:, …) → undefined. */
export function localTarget(href: string, dir: vscode.Uri): vscode.Uri | undefined {
  if (typeof href !== 'string' || /^[a-z][a-z0-9+.-]+:/i.test(href) || href.startsWith('//')) return undefined;
  let p = href.replace(/^<|>$/g, '').split('#')[0].split('?')[0];
  if (!p) return undefined;
  try {
    p = decodeURIComponent(p);
  } catch {
    return undefined;
  }
  if (isUnsafeLocalPath(p)) return undefined;
  return p.startsWith('/') ? vscode.Uri.file(p) : vscode.Uri.joinPath(dir, p);
}
