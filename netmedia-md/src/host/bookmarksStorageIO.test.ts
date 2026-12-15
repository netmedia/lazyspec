// @vitest-environment node
// Storage folder naming per platform and retries of briefly locked files (Windows).
import { expect, it } from 'vitest';
import * as path from 'node:path';
import { hash } from './bookmarksStorageFormat';
import { projectFolder, retry } from './bookmarksStorageIO';

const base = path.join('home', '.netmedia.md');
const named = (key: string) => path.join(base, 'projects', `docs-${hash(key)}`);

it('keys the folder by the exact path on macOS', () => {
  expect(projectFolder(base, '/Users/a/Docs', 'docs', 'darwin', () => false)).toBe(named('/Users/a/Docs'));
});

it('ignores case on Windows, so C:\\Work and c:\\work share one folder', () => {
  const upper = projectFolder(base, 'C:\\Work\\Docs', 'docs', 'win32', () => false);
  expect(upper).toBe(projectFolder(base, 'c:\\work\\docs', 'docs', 'win32', () => false));
  expect(upper).toBe(named('c:\\work\\docs'));
});

it('keeps an existing Windows folder keyed by the exact spelling until the new one exists', () => {
  const legacy = named('c:\\Work\\Docs');
  expect(projectFolder(base, 'c:\\Work\\Docs', 'docs', 'win32', f => f === legacy)).toBe(legacy);
  const both = new Set([legacy, named('c:\\work\\docs')]);
  expect(projectFolder(base, 'c:\\Work\\Docs', 'docs', 'win32', f => both.has(f))).toBe(named('c:\\work\\docs'));
});

it('retries a briefly locked file and gives up on other errors', async () => {
  let calls = 0;
  const locked = Object.assign(Error('busy'), { code: 'EBUSY' });
  const transient = (e: unknown) => e === locked;
  await expect(retry(async () => { if (++calls < 3) throw locked; return 'saved'; }, transient)).resolves.toBe('saved');
  expect(calls).toBe(3);
  calls = 0;
  await expect(retry(async () => { calls++; throw Error('denied'); }, transient)).rejects.toThrow('denied');
  expect(calls).toBe(1);
});
