// Weblens inputs cross two host entry points. Exercise validation and the real editor click handler.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Editor, Extension } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { isWeblensRepro } from '../src/shared/weblensLink';
import { parse } from '../src/webview/markdown/markdown';
import { extensions } from '../src/webview/markdown/schema';
import { anchorPlugin } from '../src/webview/outline/anchors';
import { startSync } from '../src/webview/sync';

const { postMessage } = vi.hoisted(() => {
  const postMessage = vi.fn();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }));
  return { postMessage };
});

const chrome = 'weblens://repro?run=run-test_1&finding=f-0123456789abcdef0123&engine=chrome';
const fixture = readFileSync(join(__dirname, 'fixtures/62-weblens-links.md'), 'utf8');

it.each([
  chrome,
  chrome + '&fix=0',
  chrome + '&vm=Lab%20Mac&fix=1',
  chrome.replace('chrome', 'safari'),
  chrome.replace('chrome', 'ios') + '&device=Lab%20iPhone%20SE%20%283rd%20generation%29',
  chrome.replace('chrome', 'android') + '&device=Lab%20Small%20Phone',
])('accepts a reproduction URL %s', href => {
  expect(isWeblensRepro(href)).toBe(true);
});

it.each([
  undefined,
  chrome.replace('weblens:', 'https:'),
  chrome.replace('weblens:', 'command:'),
  chrome.replace('repro?', 'repro.evil?'),
  chrome.replace('repro?', 'repro/?'),
  chrome.replace('repro?', 'repro:80?'),
  chrome.replace('repro?', 'user@repro?'),
  chrome + '#',
  chrome + '&engine=safari',
  chrome + '&url=https://example.com',
  chrome + '&fix=2',
  chrome + '&fix=',
  chrome + '&fix=1&',
  chrome + '&vm=%ZZ',
  chrome + '&vm=Mare%26fix%3D1',
  chrome + '&vm=Mare%0A',
  chrome + '&vm=../Mare',
  chrome + '&device=Lab%20iPhone',
  chrome.replace('chrome', 'ios') + '&vm=Nika',
  chrome.replace('chrome', 'android') + '&device=Lab%2FPixel',
  chrome.replace('chrome', 'firefox'),
  chrome.replace('run-test_1', '../somewhere'),
  chrome.replace('run-test_1', 'a'.repeat(2048)),
  chrome.replace('f-0123456789abcdef0123', 'f-0123456789ABCDEF0123'),
  chrome.replace('run=run-test_1&', ''),
])('rejects an invalid reproduction URL %s', href => {
  expect(isWeblensRepro(href)).toBe(false);
});

it('keeps web, app and document hrefs and posts them on plain clicks in the focused editor', () => {
  const page = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: page, extensions: extensions(), content: parse(fixture) });
  try {
    startSync(editor, page, () => {}, () => {});
    postMessage.mockClear();
    editor.view.focus();
    expect(editor.isFocused).toBe(true);
    const links = [...page.querySelectorAll('a')].filter(link => !link.getAttribute('href')?.startsWith('#'));
    const hrefs = [fixture.match(/weblens:\/\/[^ )]+/)?.[0], 'https://example.com', 'tel:+15550101000',
      'vscode://example.test/open', 'example+notes://open/item', 'file:///docs/notes.md', 'other.md'];
    expect(links.map(link => link.getAttribute('href'))).toEqual(hrefs);
    for (const link of links) expect(link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false);
    expect(postMessage.mock.calls).toEqual(hrefs.map(href => [{ type: 'openLink', href }]));
  } finally {
    editor.destroy();
    page.remove();
  }
});

it('scrolls a plain heading-link click inside the editor without asking the host', () => {
  const page = document.body.appendChild(document.createElement('div'));
  const anchor = Extension.create({ addProseMirrorPlugins: () => [anchorPlugin()] });
  const editor = new Editor({ element: page, extensions: [...extensions(), anchor], content: parse('[Go](#section)\n\n## Section\n') });
  const scroll = vi.fn();
  page.querySelector('h2')!.scrollIntoView = scroll;
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  try {
    startSync(editor, page, () => {}, () => {});
    editor.view.focus();
    postMessage.mockClear();
    expect(page.querySelector('a')!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(false);
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'start', behavior: 'auto' });
    expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'openLink' }));
  } finally {
    editor.destroy();
    page.remove();
  }
});
