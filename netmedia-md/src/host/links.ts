// Links from the webview: resolve local targets and open supported external links,
// and list the workspace's markdown files for "Link to page".
import * as vscode from 'vscode';
import { posix } from 'node:path';
import { isUnsafeLocalPath } from '../shared/localPath';
import { linkDestination } from '../shared/linkDestination';
import { linkAuthority, openRoute } from './markdownPreviewLinks';
import { schemePermission } from './linkPermission';
import { openLinkFile } from './linkFiles';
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

export function createLinkOpener(state: vscode.Memento) {
  const permitScheme = schemePermission(state, async scheme => {
    const allow = vscode.l10n.t('Allow');
    const always = vscode.l10n.t('Always');
    const answer = await vscode.window.showWarningMessage(vscode.l10n.t('Open {0} links?', scheme), { modal: true }, allow, always);
    // VS Code supplies the modal's Cancel button and returns undefined when dismissed.
    return answer === always ? 'always' : answer === allow ? 'allow' : undefined;
  });

  async function openLink(href: unknown, document?: vscode.Uri, docDir?: vscode.Uri): Promise<void> {
    const destination = linkDestination(href);
    if (!destination || destination.kind === 'anchor') return;
    if (destination.kind === 'external') {
      let target: vscode.Uri;
      try { target = vscode.Uri.parse(destination.href, true); } catch { return; }
      if ((target.scheme === 'vscode' || target.scheme === 'vscode-insiders') && target.authority.toLowerCase() === linkAuthority) return;
      if (!destination.needsPermission || await permitScheme(destination.scheme)) {
        // The desktop extension host accepts strings and preserves their escapes, including %2F and %26.
        // The public typings only declare Uri, which decodes these when parsed.
        await (vscode.env.openExternal as (href: string | vscode.Uri) => Thenable<boolean>)(destination.href);
      }
      return;
    }

    await openLinkFile(destination, document, docDir);
  }

  function handleUri(uri: vscode.Uri): Promise<void> | undefined {
    if (uri.scheme !== vscode.env.uriScheme || uri.authority !== linkAuthority || !uri.query.startsWith('u=')) return;
    // VS Code has already decoded the outer query. Keep the inner URL intact.
    const href = uri.query.slice(2);
    if (!uri.fragment) {
      if (uri.path === openRoute || (uri.path === '/weblens' && /^weblens:/i.test(href))) return openLink(href);
      return;
    }
    if (uri.path !== openRoute) return;
    const destination = linkDestination(href);
    if (destination?.kind !== 'path' && destination?.kind !== 'file') return;
    const source = vscode.workspace.textDocuments.find(doc => doc.uri.toString() === uri.fragment)?.uri;
    if (source) return openLink(href, source, vscode.Uri.joinPath(source, '..'));
  }

  return { openLink, handleUri };
}

export type OpenLink = ReturnType<typeof createLinkOpener>['openLink'];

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
