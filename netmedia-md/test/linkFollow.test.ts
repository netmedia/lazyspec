// Follow mode (embedding hosts opt in with data-md-link-click="follow"): a plain click follows a link, ⌘/Ctrl-click or a
// long press opens the link box on it, a selection over link text never follows. Without the option nothing changes.
// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Editor } from '@tiptap/core';

const posted: any[] = [];
vi.mock('../src/webview/bridge', () => ({
  post: (m: any) => posted.push(m),
  listPages: async () => [],
  listLinkTargets: async () => [{ title: 'Roadmap', detail: 'plans/roadmap.md', href: 'plans/roadmap.md', kind: 'page' }],
  getLinkInfo: async (href: string) => ({ kind: 'page', href, exists: true, title: 'Roadmap', detail: href }),
}));

import { TextSelection } from '@tiptap/pm/state';
import { extensions } from '../src/webview/markdown/schema';
import { parse, serialize } from '../src/webview/markdown/markdown';
import { LinkCard, LONG_PRESS } from '../src/webview/links/card';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const MD = 'See [the roadmap](docs/roadmap.md) and [intro](#intro).\n\n# Intro\n';
let editor: Editor;
let flushes = 0;
const onFlush = () => { flushes++; };

const mount = (follow: boolean) => {
  if (follow) document.body.dataset.mdLinkClick = 'follow';
  editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: [...extensions({ placeholder: false }), LinkCard], content: parse(MD) });
};
beforeEach(() => {
  (window as any).matchMedia ??= () => ({ matches: false });
  Element.prototype.scrollIntoView ??= () => {};
  posted.length = 0; flushes = 0; window.addEventListener('md-flush', onFlush); });
afterEach(() => {
  window.removeEventListener('md-flush', onFlush);
  editor.destroy();
  document.body.innerHTML = '';
  delete document.body.dataset.mdLinkClick;
});

const link = (text: string) => [...editor.view.dom.querySelectorAll('a')].find((a) => a.textContent === text)!;
const click = (text: string, init: MouseEventInit = {}) => {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init });
  link(text).dispatchEvent(e);
  return e;
};
const pointer = (type: string, text: string, pointerType: string, x = 0, y = 0) => {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  link(text).dispatchEvent(e);
};
const box = () => document.querySelector<HTMLElement>('.md-pop.md-ask');

describe('follow mode', () => {
  it('a plain click flushes edits, then asks the host to open the link', () => {
    mount(true);
    const e = click('the roadmap');
    expect(e.defaultPrevented).toBe(true);
    expect(flushes).toBe(1);
    expect(posted).toEqual([{ type: 'openLink', href: 'docs/roadmap.md', sameTab: true }]);
    expect(box()).toBeNull();
  });
  it('a same-page fragment scrolls inside the editor and posts nothing', () => {
    mount(true);
    click('intro');
    expect(posted).toEqual([]);
    expect(editor.state.selection.$from.parent.type.name).toBe('heading');
  });
  it('⌘-click and Ctrl-click open the link box on that link, with Remove link', async () => {
    mount(true);
    for (const init of [{ metaKey: true }, { ctrlKey: true }]) {
      click('the roadmap', init);
      const b = box();
      expect(b?.querySelector('input')?.value).toBe('docs/roadmap.md');
      expect(b?.querySelector('.md-ask-remove')?.textContent).toBe('Remove link');
      expect(posted).toEqual([]);
      b?.querySelector('input')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
      expect(box()).toBeNull();
    }
  });
  it('Remove link drops the mark and keeps the text', () => {
    mount(true);
    click('the roadmap', { metaKey: true });
    box()!.querySelector<HTMLButtonElement>('.md-ask-remove')!.click();
    expect(serialize(editor.getJSON())).toContain('See the roadmap and [intro](#intro).');
  });
  it('typing a new URL in the box rewrites only that link', () => {
    mount(true);
    click('the roadmap', { ctrlKey: true });
    const input = box()!.querySelector('input')!;
    input.value = 'https://example.com/plan';
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(serialize(editor.getJSON())).toContain('[the roadmap](https://example.com/plan)');
  });
  it('a selection over link text does not follow; Shift-click does not either', () => {
    mount(true);
    const a = link('the roadmap');
    const from = editor.view.posAtDOM(a, 0);
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from + 1, from + 5)));
    click('the roadmap');
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, from + 1)));
    click('the roadmap', { shiftKey: true });
    expect(posted).toEqual([]);
    expect(box()).toBeNull();
  });
  it('a long press opens the link box and swallows its click; a tap follows', async () => {
    mount(true);
    pointer('pointerdown', 'the roadmap', 'touch');
    await sleep(LONG_PRESS + 50);
    expect(box()?.querySelector('input')?.value).toBe('docs/roadmap.md');
    pointer('pointerup', 'the roadmap', 'touch');
    click('the roadmap');
    expect(posted).toEqual([]);
    box()!.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    pointer('pointerdown', 'the roadmap', 'touch');
    pointer('pointerup', 'the roadmap', 'touch');
    click('the roadmap');
    await sleep(LONG_PRESS + 50);
    expect(box()).toBeNull();
    expect(posted).toEqual([{ type: 'openLink', href: 'docs/roadmap.md', sameTab: true }]);
  });
  it('moving the finger cancels the long press', async () => {
    mount(true);
    pointer('pointerdown', 'the roadmap', 'touch', 10, 10);
    pointer('pointermove', 'the roadmap', 'touch', 40, 10);
    await sleep(LONG_PRESS + 50);
    expect(box()).toBeNull();
  });
});

describe('without the option (VS Code)', () => {
  it('clicks are left to sync.ts and anchors.ts: nothing posted, no box, no long press', async () => {
    mount(false);
    expect(click('the roadmap').defaultPrevented).toBe(false);
    click('the roadmap', { metaKey: true });
    pointer('pointerdown', 'the roadmap', 'touch');
    await sleep(LONG_PRESS + 50);
    expect(posted).toEqual([]);
    expect(box()).toBeNull();
    expect(flushes).toBe(0);
  });
});
