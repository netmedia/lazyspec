// Link policy matrix and the permission decisions used by the host modal.
import type { Memento } from 'vscode';
import { expect, it, vi } from 'vitest';
import { isExecutablePath, linkDestination } from '../src/shared/linkDestination';
import { schemePermission } from '../src/host/linkPermission';

const https = 'https://example.test/notes?item=work%20log#today';
const weblens = 'weblens://repro?run=sample&finding=f-0123456789abcdef0123&engine=chrome';

function memento(): Memento {
  const data = new Map<string, unknown>();
  return {
    keys: () => [...data.keys()],
    get: vi.fn(key => data.get(key)),
    update: vi.fn(async (key, value) => { data.set(key, value); }),
  };
}

it.each([
  [https, 'external', 'https', false],
  ['HTTP://example.test/notes', 'external', 'http', false],
  ['mailto:help@example.test', 'external', 'mailto', false],
  ['tel:+15550101000', 'external', 'tel', false],
  [weblens, 'external', 'weblens', false],
  ['vscode://example.test/open', 'external', 'vscode', false],
  ['vscode-insiders://example.test/open', 'external', 'vscode-insiders', false],
  ['example+notes://open/item', 'external', 'example+notes', true],
])('classifies %s as an external link', (href, kind, scheme, needsPermission) => {
  expect(linkDestination(href)).toMatchObject({ kind, scheme, needsPermission });
});

it.each([
  ['#section', { kind: 'anchor' }],
  ['../notes/My%20Page.md#title', { kind: 'path', path: '../notes/My Page.md', fragment: 'title' }],
  ['<My Page.md>', { kind: 'path', path: 'My Page.md' }],
  ['~/Notes/image.png', { kind: 'path', path: '~/Notes/image.png' }],
  ['/tmp/%23a%3Fb.pdf', { kind: 'path', path: '/tmp/#a?b.pdf' }],
  ['C:\\docs\\My%20Page.txt', { kind: 'path', path: '/C:/docs/My Page.txt' }],
  ['file:///notes/My%20Page.md?x=1', { kind: 'file', path: '/notes/My Page.md' }],
  ['FILE://localhost/C%3A/notes/page.md', { kind: 'file', path: '/C:/notes/page.md' }],
  ['relative/example%2esh', { kind: 'path', path: 'relative/example.sh' }],
  ['file:///docs/Example%2Ecommand#section', { kind: 'file', path: '/docs/Example.command', fragment: 'section' }],
])('classifies %s as a document destination', (href, target) => {
  expect(linkDestination(href)).toEqual(target);
});

it.each([
  'JavaScript:void(0)', 'data:text/plain,example', 'VBScript:example', ' command:example',
  'java\tscript:example', 'java%73cript:example', 'https://', 'https:\\example.test', 'custom:',
  'file:///C:/Example.exe:stream', 'file://server/docs/file.md',
  'file:////server/docs/file.md', 'file:///%5c%5cserver/docs/file.md', 'file:///docs/%00.md',
  '//server/docs/file.md', 'file:///docs/%ZZ.md', weblens + '&fix=2',
])('rejects %s before the host can act', href => {
  expect(linkDestination(href)).toBeUndefined();
});

it.each(['Example.app', 'Example.app/Contents/MacOS/Example', 'Example.tool', 'Example.MPKG', 'Example.EXE. '])(
  'marks %s for reveal-only handling',
  path => { expect(isExecutablePath(path)).toBe(true); },
);

it('remembers Always across opener instances and isolates schemes', async () => {
  const state = memento();
  const prompt = vi.fn<(scheme: string) => Promise<'always' | undefined>>().mockResolvedValueOnce('always');
  const permit = schemePermission(state, prompt);
  expect(await permit('example-notes')).toBe(true);
  expect(state.update).toHaveBeenCalledExactlyOnceWith('links.allowedScheme.example-notes', true);
  const reopened = schemePermission(state, prompt);
  expect(await reopened('example-notes')).toBe(true);
  expect(prompt).toHaveBeenCalledExactlyOnceWith('example-notes');
  expect(await reopened('other-notes')).toBe(false);
  expect(prompt).toHaveBeenCalledTimes(2);
});

it('keeps Allow in the window, ignores duplicate pending clicks and honors Cancel', async () => {
  const state = memento();
  let accept = () => {};
  const choice = new Promise<'allow'>(resolve => { accept = () => resolve('allow'); });
  const prompt = vi.fn<(scheme: string) => Promise<'allow' | undefined>>().mockReturnValueOnce(choice);
  const permit = schemePermission(state, prompt);
  const first = permit('example-notes');
  expect(await permit('example-notes')).toBe(false);
  expect(prompt).toHaveBeenCalledTimes(1);
  accept();
  expect(await first).toBe(true);
  expect(await permit('example-notes')).toBe(true);
  expect(prompt).toHaveBeenCalledTimes(1);
  expect(await schemePermission(state, prompt)('example-notes')).toBe(false);
  expect(prompt).toHaveBeenCalledTimes(2);
  expect(state.update).not.toHaveBeenCalled();
});
