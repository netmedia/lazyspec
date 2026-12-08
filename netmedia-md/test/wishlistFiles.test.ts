// Wishlist storage keeps each wish separate and preserves locally edited project instructions.
import { mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { WishlistFiles } from '../src/host/wishlistFiles';

describe('wishlist files', () => {
  let root: string;
  let files: WishlistFiles;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'md-wishlist-'));
    files = new WishlistFiles(join(root, '.wishlist'));
  });
  afterEach(async () => { await rm(root, { recursive: true, force: true }); });

  const list = () => files.list(new AbortController().signal);

  it('initializes on capture, preserves instructions, and keeps concurrent same-title wishes', async () => {
    expect(await list()).toEqual({ items: [], folderExists: false });
    await files.add('  Improve keyboard navigation  ');
    const claude = join(files.project, 'CLAUDE.md');
    expect(await readFile(claude, 'utf8')).toContain('~/macos/md');
    expect(await readFile(join(files.project, 'AGENTS.md'), 'utf8')).toContain('~/macos/md');
    await writeFile(claude, 'Local instructions\n');
    await Promise.all([files.add('Improve keyboard navigation'), files.add('Improve keyboard navigation')]);
    expect(await readFile(claude, 'utf8')).toBe('Local instructions\n');
    const items = (await list())?.items ?? [];
    expect(items).toHaveLength(3);
    expect(new Set(items.map((item) => item.id)).size).toBe(3);
    expect(items.every((item) => item.title === 'Improve keyboard navigation' && item.status === 'open')).toBe(true);
  });

  it('sorts by creation time and reflects frontmatter changes without rewriting the body', async () => {
    await files.add('New wish');
    const old = '---\r\nstatus: "discarded"\r\ncreated: 2020-01-01T05:00:00+05:00\r\n---\r\n\r\n# Old wish\r\n\r\nReason.\r\n';
    const path = join(files.project, 'old.md');
    await writeFile(path, old);
    await writeFile(join(files.project, 'invalid.md'), '# Look at me\n');
    const snapshot = await list();
    expect(snapshot?.items.map(({ title, status }) => [title, status])).toEqual([['New wish', 'open'], ['Old wish', 'discarded']]);
    expect(snapshot?.notice).toBe('One wish file could not be read.');
    expect(await readFile(path, 'utf8')).toBe(old);
  });

  it('skips symlinked wishes and refuses a symlinked project directory', async () => {
    await files.add('Local wish');
    const outside = join(root, 'outside.md');
    await writeFile(outside, 'Outside\n');
    await symlink(outside, join(files.project, 'linked.md'));
    expect(await files.resolve('linked.md')).toBeUndefined();
    expect(await files.resolve('../../outside.md')).toBeUndefined();
    expect((await list())?.items.map((item) => item.title)).toEqual(['Local wish']);
    const moved = join(root, 'moved');
    await rename(files.project, moved);
    await symlink(moved, files.project, 'junction');
    await expect(files.add('Refused')).rejects.toThrow();
  });
});
