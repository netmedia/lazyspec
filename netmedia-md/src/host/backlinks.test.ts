// @vitest-environment node
// Backlink discovery, order and filesystem cache behavior through the host entry point.
import { posix } from 'node:path';
import type { TextDocument, Uri } from 'vscode';
import { expect, it, vi } from 'vitest';
import { backlinks } from './backlinks';

const fs = vi.hoisted(() => ({ stat: vi.fn(), readFile: vi.fn() }));
const findFiles = vi.hoisted(() => vi.fn());
const open = vi.hoisted(() => [] as TextDocument[]);

function uri(path: string): Uri {
  return { path, scheme: 'file', authority: '', toString: () => `file://${path}` } as Uri;
}

vi.mock('vscode', () => ({
  Uri: { joinPath: (base: Uri, path: string) => uri(posix.join(base.path, path)) },
  workspace: {
    workspaceFolders: [{ uri: uri('/workspace') }],
    textDocuments: open,
    asRelativePath: (file: Uri) => posix.relative('/workspace', file.path),
    findFiles,
    fs,
  },
}));

it('reuses unchanged references and snippets, honors open edits, and bounds concurrent reads', async () => {
  const target = { uri: uri('/workspace/target.md') } as TextDocument;
  const sources = Array.from({ length: 40 }, (_, i) => uri(`/workspace/note ${i}.md`));
  const files = [target.uri, ...[...sources].reverse()];
  findFiles.mockResolvedValue(files);
  const content = new Map([
    [sources[0].path, { mtime: 1, text: '# First\n\nSee [the target](target.md#heading).' }],
    [sources[1].path, { mtime: 1, text: '![Image only](target.md)' }],
    [sources[2].path, { mtime: 1, text: 'A [[target.md]] reference.' }],
  ]);
  fs.stat.mockImplementation(async (file: Uri) => ({ mtime: content.get(file.path)?.mtime ?? 1 }));
  let reading = 0;
  let peak = 0;
  fs.readFile.mockImplementation(async (file: Uri) => {
    peak = Math.max(peak, ++reading);
    await Promise.resolve();
    reading--;
    return Buffer.from(content.get(file.path)?.text ?? '');
  });

  const initial = [
    { title: 'First', detail: 'note 0.md', href: 'note%200.md', snippet: 'See the target.' },
    { title: 'note 2', detail: 'note 2.md', href: 'note%202.md', snippet: '' },
  ];
  expect(await Promise.all([backlinks(target), backlinks(target)])).toEqual([initial, initial]);
  expect(fs.readFile).toHaveBeenCalledTimes(40);
  expect(peak).toBe(16);

  fs.readFile.mockClear();
  content.set(sources[0].path, { mtime: 2, text: '# Renamed\n\nRead [this](target.md) now.' });
  open.push({ uri: sources[1], getText: () => '# Draft\n\n[Unsaved](target.md)' } as TextDocument);
  files.splice(files.indexOf(sources[2]), 1);
  const changed = { ...initial[0], title: 'Renamed', snippet: 'Read this now.' };
  expect(await backlinks(target)).toEqual([
    changed,
    { title: 'Draft', detail: 'note 1.md', href: 'note%201.md', snippet: 'Unsaved' },
  ]);
  expect(fs.readFile.mock.calls).toEqual([[sources[0]]]);

  fs.readFile.mockClear();
  open.length = 0;
  expect(await backlinks(target)).toEqual([changed]);
  expect(fs.readFile).not.toHaveBeenCalled();
});
