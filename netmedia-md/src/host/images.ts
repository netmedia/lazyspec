// Image files for the webview: store pasted/dropped/picked bytes in the assets folder (saveImage), list images for
// the picker (listImages) and the toolbar's file actions (imageAction: open, reveal, copy path, replace, rename, delete).
import * as vscode from 'vscode';
import { posix } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { canCreateIn, canonicalFileIn } from './resourcePaths';
import { scopedTarget } from './trust';
import { resolveRefs } from '../shared/imageRefs';
import type { ImageAction, ImageRef, WebviewMessage } from '../protocol';
import { localTarget } from './links';
import { EXCLUDE, IMAGE_EXTS, assetsFolder, exists, inWorkspace, key, markdownFiles, referenceIndex, scanRoots, useTrash, workspaceRoots } from './workspace';

const MAX_IMAGE = 8 * 1024 * 1024;
const MIME_EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg' };

export async function saveImage(m: Extract<WebviewMessage, { type: 'saveImage' }>, docDir: vscode.Uri): Promise<string | undefined> {
  if (!vscode.workspace.isTrusted || !Object.hasOwn(MIME_EXT, m.mime) || m.data.length > Math.ceil(MAX_IMAGE / 3) * 4) return;
  return storeImage(m.name, m.mime, Buffer.from(m.data, 'base64'), docDir);
}

/** Write image bytes into the document's assets folder under a unique, sanitized name → relative, URI-encoded src. */
async function storeImage(rawName: unknown, mime: string, bytes: Uint8Array, docDir: vscode.Uri): Promise<string | undefined> {
  const folder = assetsFolder();
  if (folder === undefined || docDir.scheme !== 'file' || !bytes.length || bytes.length > MAX_IMAGE) return;
  if (typeof rawName !== 'string' || /[\\/]/.test(rawName) || rawName === '..' || rawName.includes('\0')) return undefined;
  let name = rawName.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[.-]+/, '');
  if (!name) name = 'image';
  if (mime) name = name.replace(/\.[a-z0-9]+$/, '') + '.' + MIME_EXT[mime];
  else if (!IMAGE_EXTS.includes(posix.extname(name).slice(1))) return;
  const dir = folder ? vscode.Uri.joinPath(docDir, ...folder.split('/')) : docDir;
  if (!await canCreateIn(dir.fsPath, docDir.fsPath)) return;
  await vscode.workspace.fs.createDirectory(dir);
  const actual = await canonicalFileIn(dir.fsPath, [docDir.fsPath]);
  if (!actual) return;
  const dot = name.lastIndexOf('.');
  const stem = name.slice(0, dot);
  const ext = name.slice(dot);
  for (let i = 0; i < 10000; i++) {
    const file = i ? `${stem}-${i}${ext}` : name;
    try {
      await writeFile(vscode.Uri.joinPath(vscode.Uri.file(actual), file).fsPath, bytes, { flag: 'wx', mode: 0o600 });
      return (folder ? folder.split('/').map(encodeURIComponent).join('/') + '/' : '') + encodeURIComponent(file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
}

/** Image files under the document's folder (recursively), nearest first, for the image picker. */
export async function listImages(docDir: vscode.Uri, webview: vscode.Webview): Promise<ImageRef[]> {
  const files = await vscode.workspace.findFiles(new vscode.RelativePattern(docDir, `**/*.{${[...IMAGE_EXTS, ...IMAGE_EXTS.map((e) => e.toUpperCase())].join(',')}}`), EXCLUDE, 500);
  const refs = await Promise.all(
    files.map(async (f) => {
      if (!await scopedTarget(f, docDir)) return undefined;
      const rel = posix.relative(docDir.path, f.path);
      const size = (await vscode.workspace.fs.stat(f).then((s) => s.size, () => 0)) as number;
      return { title: posix.basename(f.path), detail: rel, href: rel.split('/').map(encodeURIComponent).join('/'), preview: webview.asWebviewUri(f).toString(), size };
    }),
  );
  const depth = (r: ImageRef) => r.detail.split('/').length;
  return refs.filter((ref): ref is ImageRef & { size: number } => !!ref).sort((a, b) => depth(a) - depth(b) || a.title.localeCompare(b.title) || a.detail.localeCompare(b.detail));
}

type ImageReply = { src?: string; cancelled?: boolean };

export async function imageAction(action: ImageAction, src: string, document: vscode.TextDocument, docDir: vscode.Uri): Promise<ImageReply> {
  const cancelled = { cancelled: true };
  if (!vscode.workspace.isTrusted && ['replace', 'rename', 'deleteFile'].includes(action)) {
    void vscode.window.showWarningMessage('Trust this workspace to change image files.');
    return cancelled;
  }
  const target = localTarget(src, docDir);
  // Only local files inside the workspace (or beside this document when it is opened from outside one).
  if (!target || target.scheme !== 'file' || !await scopedTarget(target, docDir)) {
    void vscode.window.showWarningMessage(`netmedia.md: "${String(src).slice(0, 120)}" is not a local file in this workspace.`);
    return cancelled;
  }
  const name = posix.basename(target.path);
  if (!IMAGE_EXTS.includes(posix.extname(name).slice(1).toLowerCase())) {
    void vscode.window.showWarningMessage(`netmedia.md: ${name} is not an image file (${IMAGE_EXTS.join(', ')}).`);
    return cancelled;
  }
  switch (action) {
    case 'open':
      await vscode.commands.executeCommand('vscode.open', target);
      return {};
    case 'reveal':
      if (inWorkspace(target)) await vscode.commands.executeCommand('revealInExplorer', target);
      await vscode.commands.executeCommand('revealFileInOS', target);
      return {};
    case 'copyPath':
      await vscode.env.clipboard.writeText(vscode.workspace.asRelativePath(target, (vscode.workspace.workspaceFolders?.length ?? 0) > 1));
      return {};
    case 'replace': {
      const picked = await vscode.window.showOpenDialog({
        canSelectMany: false, openLabel: 'Use Image', title: 'Replace image',
        defaultUri: vscode.Uri.joinPath(target, '..'), filters: { Images: IMAGE_EXTS },
      });
      if (!picked?.[0]) return cancelled;
      if ((await vscode.workspace.fs.stat(picked[0])).size > MAX_IMAGE) return cancelled;
      const rel = await storeImage(posix.basename(picked[0].path), '', await vscode.workspace.fs.readFile(picked[0]), docDir);
      return rel ? { src: rel } : cancelled;
    }
    case 'rename': {
      if (!(await exists(target))) {
        void vscode.window.showWarningMessage(`netmedia.md: ${name} does not exist.`);
        return cancelled;
      }
      const ext = posix.extname(name);
      const others = await otherReferrers(target, document, docDir);
      const next = await vscode.window.showInputBox({
        title: 'Rename image file', value: name, valueSelection: [0, name.length - ext.length],
        prompt: others.length ? `Also used by ${others.join(', ')}: links there will NOT be updated.` : 'Every image in this document using it is updated.',
        validateInput: (v) => validName(v, ext, name),
      });
      if (next === undefined || next === name || validName(next, ext, name)) return cancelled;
      try {
        if (!await scopedTarget(target, docDir)) return cancelled;
        await vscode.workspace.fs.rename(target, vscode.Uri.joinPath(target, '..', next), { overwrite: false });
      } catch (e) {
        void vscode.window.showErrorMessage(`netmedia.md: could not rename ${name}: ${e instanceof Error ? e.message : e}`);
        return cancelled;
      }
      // keep the src exactly as written up to the file name (./, folders, ?query#hash)
      const bare = src.replace(/^<|>$/g, '');
      const cut = bare.search(/[?#]/);
      const path = cut < 0 ? bare : bare.slice(0, cut);
      return { src: path.slice(0, path.lastIndexOf('/') + 1) + encodeURIComponent(next) + (cut < 0 ? '' : bare.slice(cut)) };
    }
    case 'deleteFile': {
      const others = await otherReferrers(target, document, docDir);
      if (others.length) {
        void vscode.window.showWarningMessage(`netmedia.md: ${name} is still used by ${others.join(', ')}. Not deleted.`);
        return cancelled;
      }
      // This document: image references go away with the image nodes (the webview removes all of them);
      // links, reference definitions and Obsidian embeds would be left dangling.
      if (resolveRefs(document.getText(), docDir.path, workspaceRoots()).refersNonImage(target.path)) {
        void vscode.window.showWarningMessage(`netmedia.md: this document still links to ${name} (a link, reference definition or [[embed]]). Remove that first. Not deleted.`);
        return cancelled;
      }
      const ok = await vscode.window.showWarningMessage(`Move ${name} to the trash?`, { modal: true, detail: 'No other markdown file in the workspace uses it.' }, 'Delete');
      if (ok !== 'Delete') return cancelled;
      try {
        if (!await scopedTarget(target, docDir)) return cancelled;
        await vscode.workspace.fs.delete(target, { useTrash: useTrash.value });
      } catch (e) {
        void vscode.window.showErrorMessage(`netmedia.md: could not delete ${name}: ${e instanceof Error ? e.message : e}`);
        return cancelled;
      }
      return { src };
    }
  }
  return cancelled;
}

function validName(v: string, ext: string, old: string): string | undefined {
  if (!v.trim()) return 'Enter a file name.';
  if (/[\\/:\0]/.test(v) || v === '.' || v === '..' || v.startsWith('.')) return 'A file name only: no folders, no leading dot.';
  if (posix.extname(v).toLowerCase() !== ext.toLowerCase()) return `Keep the ${ext || 'original'} extension.`;
  if (v !== old && v.toLowerCase() === old.toLowerCase()) return 'Only the case differs: use a different name.';
  return undefined;
}

/** Workspace-relative names of markdown files other than `document` that reference `target`. */
async function otherReferrers(target: vscode.Uri, document: vscode.TextDocument, docDir: vscode.Uri): Promise<string[]> {
  const files = (await markdownFiles(scanRoots(docDir))).filter((u) => key(u) !== key(document.uri));
  return (await referenceIndex(files)).filter((f) => f.refs.refers(target.path)).map((f) => vscode.workspace.asRelativePath(f.uri));
}
