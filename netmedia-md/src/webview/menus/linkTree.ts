// Folder tree for the link box with nothing typed (pure): targets grouped by the folders of their workspace path.
// Folders come before files at every level, both in natural order ("2" before "10"); a lone wrapping folder is
// skipped so the first level shows something to choose from.
import type { LinkTarget, PageRef } from '../../protocol';

/** A link target as callers pass it; `kind` defaults to a markdown page. */
export interface PromptTarget extends PageRef { kind?: LinkTarget['kind'] }
export interface FolderNode { type: 'folder'; name: string; path: string; count: number; children: TreeNode[] }
export interface FileNode { type: 'file'; name: string; target: PromptTarget }
export type TreeNode = FolderNode | FileNode;
/** One visible row of the tree: `level` starts at 1; `parent` is the folder row the node sits in. */
export interface TreeRow { node: TreeNode; level: number; parent?: FolderNode; posinset: number; setsize: number }

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const naturalCompare = (a: string, b: string) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);

const sort = (nodes: TreeNode[]) => nodes.sort((a, b) => (a.type === b.type ? naturalCompare(a.name, b.name) : a.type === 'folder' ? -1 : 1));

export function buildLinkTree(targets: PromptTarget[]): TreeNode[] {
  const root: FolderNode = { type: 'folder', name: '', path: '', count: 0, children: [] };
  for (const target of targets) {
    const parts = (target.detail || target.href).split('/').filter(Boolean);
    const name = parts.pop() ?? target.title;
    let folder = root;
    folder.count++;
    for (const part of parts) {
      const path = folder.path ? `${folder.path}/${part}` : part;
      let next = folder.children.find((n): n is FolderNode => n.type === 'folder' && n.name === part);
      if (!next) folder.children.push(next = { type: 'folder', name: part, path, count: 0, children: [] });
      next.count++;
      folder = next;
    }
    folder.children.push({ type: 'file', name, target });
  }
  const order = (folder: FolderNode) => { sort(folder.children); for (const n of folder.children) if (n.type === 'folder') order(n); };
  order(root);
  let top = root;
  while (top.children.length === 1 && top.children[0].type === 'folder') top = top.children[0];
  return top.children;
}

/** The rows shown for the folders in `open` (by path), depth first. */
export function visibleRows(nodes: TreeNode[], open: ReadonlySet<string>, level = 1, parent?: FolderNode): TreeRow[] {
  const rows: TreeRow[] = [];
  nodes.forEach((node, i) => {
    rows.push({ node, level, parent, posinset: i + 1, setsize: nodes.length });
    if (node.type === 'folder' && open.has(node.path)) rows.push(...visibleRows(node.children, open, level + 1, node));
  });
  return rows;
}

/** The folder paths that lead to the target with `href` (to open the tree at the current link); null when absent. */
export function foldersOf(nodes: TreeNode[], href: string): string[] | null {
  for (const node of nodes) {
    if (node.type === 'file') { if (node.target.href === href) return []; continue; }
    const inside = foldersOf(node.children, href);
    if (inside) return [node.path, ...inside];
  }
  return null;
}
