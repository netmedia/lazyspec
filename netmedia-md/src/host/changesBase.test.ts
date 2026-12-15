// @vitest-environment node
// Comparison base decisions with Git status, history and index reads stubbed.
import type { Uri } from 'vscode';
import { beforeEach, expect, it, vi } from 'vitest';
import type { ChangesSource } from '../protocol';
import { readChangesBase } from './changesGit';

const git = vi.hoisted(() => vi.fn<(args: string[]) => string>());
vi.mock('vscode', () => ({}));
vi.mock('node:child_process', () => ({
  execFile(_bin: string, args: string[], _options: unknown, callback: (error: Error | null, stdout: Buffer) => void) {
    try { callback(null, Buffer.from(git(args.slice(1)))); }
    catch (error) { callback(error as Error, Buffer.alloc(0)); }
    return {};
  },
}));

const sha = 'a'.repeat(40);
const uri = { fsPath: '/repo/note.md', scheme: 'file' } as Uri;
const show = vi.fn<(ref: string, path: string) => Promise<string>>();
const file = {
  relative: 'note.md',
  repo: { rootUri: { fsPath: '/repo' } as Uri, state: { onDidChange: vi.fn() }, show },
};

function useStatus(status: string) {
  git.mockImplementation(args => args[0] === '--no-optional-locks' && args[1] === 'status' ? status : '');
}

function read(source: ChangesSource) {
  return readChangesBase(file, uri, { source, ref: sha, gitAvailable: true });
}

beforeEach(() => {
  show.mockReset();
  git.mockReset();
});

it.each([
  ['?? note.md\0', 'head', 'Untracked'],
  ['?? note.md\0', 'staged', 'Untracked'],
  ['!! note.md\0', 'save', 'Ignored'],
  [' A note.md\0', 'staged', 'Untracked'],
] as const)('reports %j without a comparison for %s', async (status, source, label) => {
  useStatus(status);
  expect(await read(source)).toMatchObject({ text: null, unavailable: { label } });
  expect(show).not.toHaveBeenCalled();
  expect(git).toHaveBeenCalledTimes(1);
});

it('distinguishes a staged addition from a tracked file missing in the selected commit', async () => {
  show.mockRejectedValue(new Error('Path absent from tree'));
  useStatus('A  note.md\0');
  expect(await read('head')).toMatchObject({ text: null, unavailable: { label: 'New file · staged' } });
  useStatus(' M note.md\0');
  expect(await read('commit')).toMatchObject({ text: null, unavailable: { label: 'No base version' } });
});

it('recognizes an empty indexed blob and a missing index entry as different states', async () => {
  git.mockImplementation(args => args[0] === 'ls-files' && args[1] === '--stage'
    ? '100644 ' + sha + ' 0\tnote.md\0' : '');
  expect(await read('staged')).toEqual({ text: '' });
  useStatus('D  note.md\0');
  expect(await read('staged')).toMatchObject({ text: null, unavailable: { label: 'No base version' } });
});

it.each([' M note.md\0', ''])('uses the committed base for tracked status %j', async status => {
  useStatus(status);
  show.mockResolvedValue('Committed note\n');
  expect(await read('head')).toEqual({ text: 'Committed note\n' });
});

it('reports when there is no repository', async () => {
  expect(await readChangesBase(undefined, uri, { source: 'save', ref: '', gitAvailable: true }))
    .toMatchObject({ text: null, unavailable: { label: 'Not in Git' } });
  expect(git).not.toHaveBeenCalled();
});
