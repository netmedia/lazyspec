// The editor-free link box: folder tree with nothing typed (ARIA tree, arrow keys), ranked matches with badges while
// typing, "#" only with a headings provider, a typed URL as is, Esc, and the optional Remove link button.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { openLinkPrompt } from '../src/webview/menus/linkPrompt';
import type { LinkPromptOptions, PromptTarget } from '../src/webview/menus/linkPrompt';

const T: PromptTarget[] = [
  { title: 'Start here', detail: '00-start-here.md', href: '/start' },
  { title: 'BD brief', detail: 'partner/bd-brief.md', href: '/partner/bd-brief', badges: ['Restricted', 'Unpublished'] },
  { title: 'Outreach', detail: 'partner/outreach.md', href: '/partner/outreach' },
  { title: 'Costs', detail: 'internal/costs.md', href: '/internal/costs', badges: ['Restricted'] },
];
const open = (o: Partial<LinkPromptOptions> = {}) => {
  const done = vi.fn();
  const h = openLinkPrompt({ anchorRect: { left: 10, bottom: 20 }, targets: T, done, ...o });
  const input = h.element.querySelector('input')!;
  const list = h.element.querySelector<HTMLElement>('.md-ask-list')!;
  const key = (k: string, init: KeyboardEventInit = {}) => input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init }));
  const type = (v: string) => { input.value = v; input.dispatchEvent(new Event('input')); };
  const rows = () => [...list.querySelectorAll<HTMLElement>('.md-row')];
  const selected = () => list.querySelector<HTMLElement>('.md-row.sel');
  return { h, done, input, list, key, type, rows, selected };
};
const title = (r: Element | null) => r?.querySelector('.md-title')?.textContent;
afterEach(() => { document.body.innerHTML = ''; });

describe('openLinkPrompt', () => {
  it('shows folders first, collapsed, as an ARIA tree when nothing is typed', () => {
    const { list, rows, input } = open();
    expect(list.getAttribute('role')).toBe('tree');
    expect(rows().map(title)).toEqual(['internal', 'partner', 'Start here']);
    expect(rows().map((r) => r.getAttribute('role'))).toEqual(['treeitem', 'treeitem', 'treeitem']);
    expect(rows()[1].getAttribute('aria-expanded')).toBe('false');
    expect(rows()[2].hasAttribute('aria-expanded')).toBe(false);
    expect(input.getAttribute('aria-expanded')).toBe('true');
  });
  it('moves with Up/Down, opens and closes folders with Right/Left, and picks with Enter', () => {
    const { key, rows, selected, done, input } = open();
    key('ArrowDown'); key('ArrowDown');
    expect(title(selected())).toBe('partner');
    expect(input.getAttribute('aria-activedescendant')).toBe(selected()!.id);
    key('ArrowRight');
    expect(rows().map(title)).toEqual(['internal', 'partner', 'BD brief', 'Outreach', 'Start here']);
    expect(rows()[2].getAttribute('aria-level')).toBe('2');
    expect(title(selected())).toBe('partner');
    key('ArrowRight');
    expect(title(selected())).toBe('BD brief');
    key('ArrowLeft');
    expect(title(selected())).toBe('partner');
    key('ArrowLeft');
    expect(rows().map(title)).toEqual(['internal', 'partner', 'Start here']);
    key('Enter');
    expect(rows()[1].getAttribute('aria-expanded')).toBe('true');
    key('ArrowDown');
    key('Enter');
    expect(done).toHaveBeenCalledWith('/partner/bd-brief', T[1]);
  });
  it('shows badges in tree rows and in typed results', () => {
    const { key, rows, type, list } = open();
    key('ArrowDown'); key('ArrowDown'); key('ArrowRight');
    expect([...rows()[2].querySelectorAll('.md-badge')].map((b) => b.textContent)).toEqual(['Restricted', 'Unpublished']);
    type('cost');
    expect(list.getAttribute('role')).toBe('listbox');
    expect(rows().map((r) => r.getAttribute('role'))).toEqual(['option']);
    expect(rows()[0].querySelector('.md-badge')?.textContent).toBe('Restricted');
  });
  it('lists every target in the tree, with no limit', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ title: `p${i}`, detail: `p${i}.md`, href: `p${i}` }));
    expect(open({ targets: many }).rows()).toHaveLength(30);
  });
  it('opens the tree at the current link', () => {
    const { type, rows } = open({ initial: '/partner/outreach' });
    expect(rows().map(title)).toEqual(['Outreach']); // the typed path matches
    type('');
    expect(rows().map(title)).toEqual(['internal', 'partner', 'BD brief', 'Outreach', 'Start here']);
  });
  it('offers headings for "#" only with a provider', () => {
    const plain = open();
    plain.type('#');
    expect(plain.rows()).toHaveLength(0);
    document.body.innerHTML = '';
    const { type, rows } = open({ headings: () => [{ text: 'Goals', slug: 'goals', level: 2 }] });
    type('#');
    expect(rows().map(title)).toEqual(['Goals']);
  });
  it('takes a typed URL as is and cancels on Escape', () => {
    const a = open();
    a.type('https://example.com');
    expect(a.rows()).toHaveLength(0);
    a.key('Enter');
    expect(a.done).toHaveBeenCalledWith('https://example.com', undefined);
    const b = open();
    b.key('Escape');
    expect(b.done).toHaveBeenCalledWith(null, undefined);
    expect(document.querySelector('.md-ask')).toBeNull();
  });
  it('picks the first match with pickFirst', () => {
    const { type, key, done } = open({ pickFirst: true });
    type('outre');
    key('Enter');
    expect(done).toHaveBeenCalledWith('/partner/outreach', T[2]);
  });
  it('shows Remove link only with onRemove, which replaces done', () => {
    expect(open().h.element.querySelector('.md-ask-remove')).toBeNull();
    const onRemove = vi.fn();
    const { h, done } = open({ onRemove });
    const b = h.element.querySelector<HTMLButtonElement>('.md-ask-remove')!;
    expect(b.textContent).toBe('Remove link');
    b.click();
    expect(onRemove).toHaveBeenCalledOnce();
    expect(done).not.toHaveBeenCalled();
  });
  it('stays open for a press inside the box (Safari: no relatedTarget) and closes when focus leaves', () => {
    const onRemove = vi.fn();
    const { h, input, done } = open({ onRemove });
    const b = h.element.querySelector<HTMLButtonElement>('.md-ask-remove')!;
    b.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(h.element.isConnected).toBe(true);
    b.click();
    expect(onRemove).toHaveBeenCalledOnce();
    const c = open();
    c.input.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }));
    expect(c.done).toHaveBeenCalledWith(null, undefined);
    expect(done).not.toHaveBeenCalled();
  });
  it('moves to the first and last row with Home/End once a row is active', () => {
    const { key, selected, input } = open();
    key('Home');
    expect(selected()).toBeNull(); // no row active: the caret moves
    key('ArrowDown'); key('End');
    expect(title(selected())).toBe('Start here');
    key('Home');
    expect(title(selected())).toBe('internal');
    expect(input.getAttribute('aria-haspopup')).toBe('tree');
  });
  it('shows an error and stays usable when the targets fail to load', async () => {
    const { h, rows, input, key, done } = open({ targets: () => Promise.reject(new Error('offline')) });
    await new Promise((r) => setTimeout(r, 0));
    expect(h.element.querySelector('.md-ask-status')?.textContent).toMatch(/Could not load/);
    expect(rows()).toHaveLength(0);
    input.value = 'https://example.com';
    key('Enter');
    expect(done).toHaveBeenCalledWith('https://example.com', undefined);
  });
  it('waits for async targets and works as a plain input without them', async () => {
    const a = open({ targets: async () => T });
    expect(a.rows()).toHaveLength(0);
    await Promise.resolve();
    expect(a.rows()).toHaveLength(3);
    document.body.innerHTML = '';
    const b = open({ targets: undefined });
    expect(b.list).toBeNull();
    expect(b.input.hasAttribute('role')).toBe(false);
  });
});
