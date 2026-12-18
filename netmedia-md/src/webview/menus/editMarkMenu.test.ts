// The menu on coloured text: opening, acting on the whole mark, and leaving the caret and other menus alone.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { composeBody, parse } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { tableExtensions } from '../tables';
import { EditMarkMenu } from './editMarkMenu';

vi.hoisted(() => vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: vi.fn() })));
Range.prototype.getClientRects = () => Object.assign([new DOMRect()], { item: () => null });
Range.prototype.getBoundingClientRect = () => new DOMRect();
document.elementFromPoint = () => null;

const editors: Editor[] = [];
afterEach(() => { for (const editor of editors.splice(0)) editor.destroy(); document.querySelectorAll('.md-pop').forEach(el => el.remove()); });

function open(md: string) {
  const editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: [...extensions(), EditMarkMenu, ...tableExtensions()], content: parse(md) });
  editors.push(editor);
  const mark = () => editor.view.dom.querySelector<HTMLElement>('.md-edit')!;
  const fire = (type: string, init: MouseEventInit = {}, target: Element = mark()) => {
    target.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, ...init }));
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, detail: 1, ...init });
    target.dispatchEvent(event);
    return event;
  };
  const menu = () => document.querySelector<HTMLElement>('.md-edit-menu');
  return { editor, fire, menu, text: () => composeBody(editor.state.doc).text,
    rows: () => [...(menu()?.querySelectorAll('.md-title') ?? [])].map(el => el.textContent),
    pick: (title: string) => [...menu()!.querySelectorAll<HTMLElement>('.md-row')].find(row => row.textContent!.includes(title))!.click() };
}

describe('edit mark menu', () => {
  it('opens on a click without taking focus, and changes or removes the mark', () => {
    const doc = open('a <ins>b **c**</ins> d');
    doc.editor.view.focus();
    doc.fire('click');
    expect(doc.rows()).toEqual(['Change to deleted', 'Remove mark']);
    expect(doc.menu()!.contains(document.activeElement)).toBe(false);
    doc.pick('Change to deleted');
    expect(doc.text()).toBe('a <del>b **c**</del> d\n');
    expect(doc.menu()).toBeNull();
    doc.fire('click');
    expect(doc.rows()[0]).toBe('Change to added');
    doc.pick('Remove mark');
    expect(doc.text()).toBe('a b **c** d\n');
  });

  it('closes on typing, Escape, editing and scrolling', () => {
    const doc = open('a <ins>b</ins> d');
    const closes: (() => unknown)[] = [
      () => doc.editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true })),
      () => doc.editor.view.dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
      () => doc.editor.view.dispatch(doc.editor.state.tr.insertText('x', 1)),
      () => window.dispatchEvent(new Event('scroll')),
    ];
    for (const close of closes) {
      doc.fire('click');
      expect(doc.menu()).not.toBeNull();
      close();
      expect(doc.menu()).toBeNull();
    }
  });

  it('shows nothing for modified clicks, unmarked text, a selection or a read-only document', () => {
    const doc = open('a <ins>b</ins> d');
    doc.fire('click', { metaKey: true });
    doc.fire('click', {}, doc.editor.view.dom.querySelector('p')!);
    doc.editor.commands.setTextSelection({ from: 1, to: 4 });
    doc.fire('click');
    expect(doc.fire('contextmenu', { button: 2 }).defaultPrevented).toBe(false);
    doc.editor.commands.setTextSelection(1);
    doc.editor.setEditable(false);
    doc.fire('click');
    expect(doc.menu()).toBeNull();
  });

  it('wins over the table menu on a right click, and only there', () => {
    const doc = open('| A | B |\n| - | - |\n| <ins>x</ins> | y |');
    expect(doc.fire('contextmenu', { button: 2 }).defaultPrevented).toBe(true);
    expect(doc.rows()).toEqual(['Change to deleted', 'Remove mark']);
    expect(doc.menu()!.contains(document.activeElement)).toBe(true);
    expect(document.querySelector('.md-tbl-menu')).toBeNull();
    doc.fire('contextmenu', { button: 2 }, doc.editor.view.dom.querySelectorAll('td')[1]);
    expect(document.querySelector('.md-tbl-menu')).not.toBeNull();
  });

  it('marks and clears with the shortcuts only when text is selected', () => {
    const doc = open('one two');
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, keyCode: key.charCodeAt(0), ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true });
      doc.editor.view.dom.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(press('A')).toBe(false);
    doc.editor.commands.setTextSelection({ from: 1, to: 4 });
    expect(press('A')).toBe(true);
    expect(doc.text()).toBe('<ins>one</ins> two\n');
    press('D');
    expect(doc.text()).toBe('<del>one</del> two\n');
    press('D');
    expect(doc.text()).toBe('one two\n');
  });
});
