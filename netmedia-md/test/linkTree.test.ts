// Link box folder tree: folders before files, natural order, nesting, a lone wrapping folder skipped, visible rows.
import { describe, expect, it } from 'vitest';
import { buildLinkTree, foldersOf, visibleRows } from '../src/webview/menus/linkTree';
import type { FolderNode, PromptTarget, TreeNode } from '../src/webview/menus/linkTree';

const page = (detail: string, badges?: string[]): PromptTarget => ({ title: detail.split('/').pop()!.replace(/\.md$/, ''), detail, href: detail, ...(badges ? { badges } : {}) });
const names = (nodes: TreeNode[]) => nodes.map((n) => (n.type === 'folder' ? `${n.name}/` : n.name));

describe('buildLinkTree', () => {
  const T = [page('zeta.md'), page('partner/b-10.md'), page('10-money.md'), page('internal/costs.md', ['Restricted']), page('partner/b-2.md'), page('2-start.md'), page('partner/deep/x.md')];
  it('lists folders first, then root files, both in natural order', () => {
    expect(names(buildLinkTree(T))).toEqual(['internal/', 'partner/', '2-start.md', '10-money.md', 'zeta.md']);
  });
  it('nests folders and counts every file below a folder', () => {
    const partner = buildLinkTree(T).find((n) => n.name === 'partner') as FolderNode;
    expect(names(partner.children)).toEqual(['deep/', 'b-2.md', 'b-10.md']);
    expect(partner.count).toBe(3);
    expect((partner.children[0] as FolderNode).path).toBe('partner/deep');
  });
  it('keeps badges on the targets', () => {
    const internal = buildLinkTree(T).find((n) => n.name === 'internal') as FolderNode;
    expect(internal.children[0].type === 'file' && internal.children[0].target.badges).toEqual(['Restricted']);
  });
  it('skips a lone folder that wraps everything', () => {
    expect(names(buildLinkTree([page('docs/a.md'), page('docs/guide/b.md')]))).toEqual(['guide/', 'a.md']);
  });
  it('shows rows of open folders only, with level, parent and position', () => {
    const tree = buildLinkTree(T);
    expect(visibleRows(tree, new Set()).map((r) => r.level)).toEqual([1, 1, 1, 1, 1]);
    const rows = visibleRows(tree, new Set(['partner']));
    expect(rows.map((r) => `${r.level}:${r.node.name}`)).toEqual(['1:internal', '1:partner', '2:deep', '2:b-2.md', '2:b-10.md', '1:2-start.md', '1:10-money.md', '1:zeta.md']);
    expect(rows[3].parent?.path).toBe('partner');
    expect([rows[3].posinset, rows[3].setsize]).toEqual([2, 3]);
  });
  it('finds the folders that lead to a target', () => {
    const tree = buildLinkTree(T);
    expect(foldersOf(tree, 'partner/deep/x.md')).toEqual(['partner', 'partner/deep']);
    expect(foldersOf(tree, 'zeta.md')).toEqual([]);
    expect(foldersOf(tree, 'nope.md')).toBeNull();
  });
});
