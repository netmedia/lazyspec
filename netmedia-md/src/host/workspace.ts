// Workspace file helpers shared by links, images and cleanup: globs, URI keys and containment,
// markdown file discovery, reading (open documents win) and the per-file reference index.
import * as vscode from 'vscode';
import { pathKey as keyOf, resolveRefs } from '../shared/imageRefs';

export const MD_GLOB = '**/*.{md,markdown}';
export const EXCLUDE = '**/{node_modules,.git,dist,out,.vscode-test}/**';
export const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'avif'];

/** Deleted images go to the OS trash; the integration tests switch this off so they never touch the real Trash. */
export const useTrash = { value: true };

export const key = (u: vscode.Uri) => u.toString();

export const assetsFolder = () => {
  const raw = vscode.workspace.getConfiguration('mdEditor').get<string>('assetsFolder', 'assets');
  if (typeof raw !== 'string') return undefined;
  const clean = raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '');
  return clean.startsWith('/') || /[:\0]/.test(clean) || clean.split('/').includes('..') ? undefined : clean;
};

export async function exists(u: vscode.Uri) {
  try {
    await vscode.workspace.fs.stat(u);
    return true;
  } catch {
    return false;
  }
}

export const pathKey = (u: vscode.Uri) => keyOf(u.path); // NFC + lower case: case-insensitive volumes, NFD names on macOS
export const inside = (u: vscode.Uri, root: vscode.Uri) =>
  u.scheme === root.scheme && u.authority === root.authority && (pathKey(u) === pathKey(root) || pathKey(u).startsWith(pathKey(root).replace(/\/$/, '') + '/'));
export const inWorkspace = (u: vscode.Uri) => (vscode.workspace.workspaceFolders ?? []).some((f) => inside(u, f.uri));

/** Markdown files under the workspace, or under `roots` (any folder, e.g. a document outside the workspace). */
export async function markdownFiles(roots?: vscode.Uri[]): Promise<vscode.Uri[]> {
  if (!roots) return vscode.workspace.findFiles(MD_GLOB, EXCLUDE, 5000);
  const all = await Promise.all(roots.map((r) => vscode.workspace.findFiles(new vscode.RelativePattern(r, MD_GLOB), EXCLUDE, 5000)));
  const seen = new Set<string>();
  return all.flat().filter((u) => !seen.has(key(u)) && !!seen.add(key(u)));
}

async function readText(u: vscode.Uri): Promise<string> {
  const open = vscode.workspace.textDocuments.find((d) => key(d.uri) === key(u));
  if (open) return open.getText();
  try {
    return Buffer.from(await vscode.workspace.fs.readFile(u)).toString('utf8');
  } catch {
    return '';
  }
}

export const workspaceRoots = () => (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.path);
type Refs = ReturnType<typeof resolveRefs>;
/** What each markdown file references (see shared/imageRefs.ts: links, images, definitions, <img src>, Obsidian embeds). */
export async function referenceIndex(files: vscode.Uri[]): Promise<{ uri: vscode.Uri; refs: Refs }[]> {
  const roots = workspaceRoots();
  return Promise.all(files.map(async (uri) => ({ uri, refs: resolveRefs(await readText(uri), vscode.Uri.joinPath(uri, '..').path, roots) })));
}

/** Roots searched for references to a file: the workspace, plus the document's folder when it lives outside it. */
export const scanRoots = (docDir: vscode.Uri) => (inWorkspace(docDir) ? undefined : [...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri), docDir]);
