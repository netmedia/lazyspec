// Shared popup keyboard behavior and filtering.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { Popup, closeOnOutside, filterItems, score } from './popup';

const items = [
  { title: 'Text', keys: 'paragraph plain', section: 'Basic blocks' },
  { title: 'Heading 1', keys: 'h1 title', section: 'Basic blocks' },
  { title: 'Heading 2', keys: 'h2', section: 'Basic blocks' },
  { title: 'Bulleted list', keys: 'bullet ul unordered', section: 'Lists' },
  { title: 'To-do list', keys: 'todo task checkbox', section: 'Lists' },
  { title: 'Note', keys: 'callout alert note', section: 'Callouts' },
  { title: 'Warning', keys: 'callout alert warning', section: 'Callouts' },
  { title: 'Image from URL', keys: 'img picture', section: 'Media' },
  { title: 'Divider', keys: 'hr rule line', section: 'Advanced' },
];
const titles = (q: string) => filterItems(items, q).map((i) => i.title);

describe('slash filter', () => {
  it('empty query keeps everything in order', () => expect(titles('')).toEqual(items.map((i) => i.title)));
  it('aliases', () => {
    expect(titles('h1')[0]).toBe('Heading 1');
    expect(titles('todo')).toEqual(['To-do list']);
    expect(titles('ul')).toEqual(['Bulleted list']);
    expect(titles('hr')).toEqual(['Divider']);
    expect(titles('img')).toEqual(['Image from URL']);
  });
  it('callout keyword hits the whole group', () => expect(titles('call')).toEqual(['Note', 'Warning']));
  it('word prefixes', () => expect(titles('head 2')[0]).toBe('Heading 2'));
  it('title prefix beats alias', () => expect(score('he', 'Heading 1')).toBeGreaterThan(score('he', 'Text', 'help')));
  it('fuzzy subsequence from a word start', () => expect(titles('bltd')).toEqual(['Bulleted list']));
  it('no match', () => expect(titles('zzzz')).toEqual([]));
});


describe('popup keyboard and focus', () => {
  afterEach(() => document.body.replaceChildren());

  it('jumps to the ends of a menu while leaving Home and End to a search field', () => {
    const options = [{ title: 'First', run: vi.fn() }, { title: 'Last', run: vi.fn() }];
    const menu = new Popup('', 'menu', 'Actions');
    menu.setItems(options);
    const key = (key: string) => new KeyboardEvent('keydown', { key });
    expect(menu.key(key('End'))).toBe(true);
    expect(menu.el.querySelector('.sel')?.textContent).toBe('Last');
    expect(menu.key(key('Home'))).toBe(true);
    expect(menu.el.querySelector('.sel')?.textContent).toBe('First');
    const search = new Popup('', 'listbox', 'Files', { input: 'Search' });
    search.setItems(options);
    expect(search.key(key('End'))).toBe(false);
    expect(search.key(key('Home'))).toBe(false);
  });

  it.each([false, true])('Tab closes without invoking an action (shift=%s)', (shiftKey) => {
    const origin = document.body.appendChild(document.createElement('button'));
    origin.focus();
    const run = vi.fn();
    const popup = new Popup('', 'menu', 'Table actions');
    popup.setItems([{ title: 'Delete column', run }]);
    popup.focus();
    const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true });
    popup.list.dispatchEvent(event);
    expect(popup.closed).toBe(true);
    expect(run).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(origin);
    expect(event.defaultPrevented).toBe(false);
  });

  it('Tab returns to the caret without traversing document widgets', () => {
    const editor = document.body.appendChild(document.createElement('div'));
    editor.tabIndex = 0;
    Object.defineProperty(editor, 'isContentEditable', { value: true });
    const popup = new Popup('', 'menu', 'Table actions');
    popup.focus(editor);
    const event = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    popup.list.dispatchEvent(event);
    expect(popup.closed).toBe(true);
    expect(document.activeElement).toBe(editor);
    expect(event.defaultPrevented).toBe(true);
  });

  it('uses the focused editor as the owner of inline suggestions and clears the relationship on close', () => {
    const editor = document.body.appendChild(document.createElement('div'));
    editor.setAttribute('role', 'textbox');
    const popup = new Popup('', 'listbox', 'Insert block', { anchorInput: editor });
    popup.setItems([{ title: 'Heading', run: vi.fn() }]);
    expect(editor.getAttribute('aria-controls')).toBe(popup.list.id);
    expect(editor.getAttribute('aria-activedescendant')).toBe(popup.list.firstElementChild?.id);
    popup.setItems([]);
    expect(editor.hasAttribute('aria-activedescendant')).toBe(false);
    expect(popup.el.querySelector('[role=status]')?.textContent).toBe('No results');
    popup.close();
    expect(editor.hasAttribute('aria-controls')).toBe(false);
    expect(editor.getAttribute('role')).toBe('textbox');
  });

  it('keeps Escape local and lets an outside click keep its focus', () => {
    const origin = document.body.appendChild(document.createElement('button'));
    const outside = document.body.appendChild(document.createElement('button'));
    const popup = new Popup('', 'menu', 'Block options');
    const bubble = vi.fn();
    document.body.addEventListener('keydown', bubble, { once: true });
    popup.focus(origin);
    popup.list.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    document.body.removeEventListener('keydown', bubble);
    expect(bubble).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(origin);

    const next = new Popup('', 'listbox', 'Link to page', { input: 'Search' });
    closeOnOutside(next);
    next.focus(origin);
    outside.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(next.closed).toBe(true);
    expect(document.activeElement).not.toBe(origin);
  });
});
