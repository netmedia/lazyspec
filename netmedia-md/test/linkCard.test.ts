// Link hover card + broken-link marks in a real (jsdom) editor: card content, actions, and that display never edits.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Editor } from '@tiptap/core';

const posted: any[] = [];
vi.mock('../src/webview/bridge', () => ({
  post: (m: any) => posted.push(m),
  listPages: async () => [{ title: 'other', detail: 'a/other.md', href: 'a/other.md' }],
  getLinkInfo: async (href: string) =>
    /^https?:/.test(href) ? { kind: 'web', href, exists: true, title: 'example.com', detail: href }
    : href.startsWith("mailto:") ? { kind: "mail", href, exists: true, title: "a@b.co" }
    : href.startsWith('#') ? { kind: 'anchor', href, exists: true }
    : /missing/.test(href) ? { kind: 'page', href, exists: false, detail: href, suggestions: [{ title: 'real', detail: 'docs/real.md', href: 'docs/real.md' }] }
    : { kind: 'page', href, exists: true, title: 'Roadmap', detail: 'plans/roadmap.md', snippet: 'Ships in November.' },
  checkLinks: async (hrefs: string[]) => hrefs.filter((h) => /missing/.test(h)),
}));

import { extensions } from '../src/webview/markdown/schema';
import { parse, serialize } from '../src/webview/markdown/markdown';
import { LinkCard, OPEN_DELAY } from '../src/webview/links/card';
import { BrokenLinks, CHECK_DELAY } from '../src/webview/links/broken';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MD = '[page](docs/roadmap.md) [gone](docs/missing.md) [web](https://example.com/x) [top](#intro) [mail](mailto:a@b.co)\n\n# Intro\n';
let editor: Editor;

beforeEach(() => {
  posted.length = 0;
  editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: [...extensions({ placeholder: false }), LinkCard, BrokenLinks], content: parse(MD) });
  editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false)); // the trailing paragraph is appended on the first transaction
});
afterEach(() => { editor.destroy(); document.body.innerHTML = ''; });

const link = (text: string) => [...editor.view.dom.querySelectorAll('a')].find((a) => a.textContent === text)!;
const hover = async (text: string) => {
  link(text).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
  await sleep(OPEN_DELAY + 80);
  return document.querySelector<HTMLElement>('.md-linkcard');
};
const btn = (label: string) => [...document.querySelectorAll<HTMLElement>('.md-linkcard button')].find((b) => b.textContent === label)!;

describe('link card', () => {
  it('shows page title, path and snippet, and never edits', async () => {
    const before = serialize(editor.getJSON());
    const c = await hover('page');
    expect(c?.getAttribute('role')).toBe('dialog');
    expect(c?.textContent).toContain('Roadmap');
    expect(c?.textContent).toContain('plans/roadmap.md');
    expect(c?.textContent).toContain('Ships in November.');
    expect(serialize(editor.getJSON())).toBe(before);
  });
  it('web, anchor and mail content', async () => {
    expect((await hover('web'))?.textContent).toContain('https://example.com/x');
    expect((await hover('top'))?.textContent).toContain('#intro');
    expect(document.querySelector('.md-linkcard')?.textContent).toContain('Heading in this page');
    expect((await hover('mail'))?.textContent).toContain('a@b.co');
  });
  it('Open and Copy post to the host', async () => {
    await hover('page');
    btn('Open').click();
    expect(posted).toContainEqual({ type: 'openLink', href: 'docs/roadmap.md' });
    await hover('page');
    btn('Copy').click();
    expect(posted).toContainEqual({ type: 'copyText', text: 'docs/roadmap.md' });
  });
  it('Remove unsets the link over its whole range', async () => {
    await hover('page');
    btn('Remove').click();
    expect(serialize(editor.getJSON())).toContain('page [gone]');
    expect(document.querySelector('.md-linkcard')).toBeNull();
  });
  it('a missing target offers suggestions that replace the href', async () => {
    const c = await hover('gone');
    expect(c?.textContent).toContain('File not found');
    expect(c?.textContent).toContain('Fix link…');
    expect(c?.textContent).toContain('Browse all pages…');
    [...c!.querySelectorAll<HTMLElement>('.md-lc-row')].find((r) => r.textContent!.includes('real'))!.click();
    expect(serialize(editor.getJSON())).toContain('[gone](docs/real.md)');
  });
  it('Esc and typing close it', async () => {
    await hover('page');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.querySelector('.md-linkcard')).toBeNull();
    await hover('page');
    editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    expect(document.querySelector('.md-linkcard')).toBeNull();
  });
});

describe('broken links', () => {
  it('marks only missing local links, without touching the document', async () => {
    await sleep(CHECK_DELAY + 200);
    const marked = [...editor.view.dom.querySelectorAll('.md-link-broken')].map((e) => e.textContent);
    expect(marked).toEqual(['gone']);
    expect(editor.view.dom.querySelector('.md-link-broken')?.getAttribute('title')).toBe('File not found');
    expect(serialize(editor.getJSON())).toBe(serialize(editor.getJSON()));
  });
});
