// Table grip placement, scroll isolation and menu targets through the mounted editor.
import { Editor } from '@tiptap/core';
import { afterEach, expect, it, vi } from 'vitest';
import { parse } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { tableGrips } from './grips';
import { columnItems, rowItems } from './menu';

let editor: Editor;
afterEach(() => {
  editor.destroy();
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount() {
  vi.useFakeTimers();
  vi.stubGlobal('scrollY', 300);
  vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(800);
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({ element, extensions: extensions(), content: parse('| A | B |\n|---|---|\n| C | D |') });
  editor.registerPlugin(tableGrips(editor));
  const table = element.querySelector('table')!;
  const wrapper = table.closest('.tableWrapper')!;
  const cell = table.rows[1].cells[1];
  vi.spyOn(wrapper, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 200, 80));
  vi.spyOn(table, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 50, 400, 80));
  const bounds = vi.spyOn(cell, 'getBoundingClientRect').mockReturnValue(new DOMRect(260, 90, 200, 40));
  const hover = (target: Element) => {
    target.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    vi.advanceTimersToNextFrame();
  };
  hover(cell);
  const layer = document.querySelector<HTMLElement>('.md-tbl-ui')!;
  const buttons = Array.from(layer.querySelectorAll('button'));
  return { wrapper, table, cell, bounds, hover, layer, buttons };
}

it('keeps the grips still on page scroll and repositions the same buttons when their wrapper scrolls', () => {
  const { wrapper, cell, bounds, hover, layer, buttons } = mount();
  const [col, row, addCol, addRow] = buttons;
  expect(buttons.map(b => [b.style.left, b.style.top])).toEqual([
    ['268px', '338px'], ['74px', '398px'], ['302px', '378px'], ['188px', '432px'],
  ]);
  expect(row.title).toBe('Row 1 actions');
  expect(col.title).toBe('Column 2 actions');
  const mutations = new MutationObserver(() => {});
  mutations.observe(layer, { subtree: true, childList: true, attributes: true });
  bounds.mockClear();
  vi.stubGlobal('scrollY', 350);
  window.dispatchEvent(new Event('scroll'));
  document.dispatchEvent(new Event('scroll'));
  hover(cell);
  expect(bounds).not.toHaveBeenCalled();
  expect(mutations.takeRecords()).toEqual([]);
  mutations.disconnect();

  bounds.mockReturnValue(new DOMRect(20, 40, 60, 40));
  wrapper.dispatchEvent(new Event('scroll'));
  vi.advanceTimersToNextFrame();
  expect(bounds).toHaveBeenCalledTimes(1);
  expect(col.style.display).toBe('none');
  bounds.mockReturnValue(new DOMRect(20, 40, 200, 40));
  wrapper.dispatchEvent(new Event('scroll'));
  vi.advanceTimersToNextFrame();
  expect(col.style.display).toBe('');
  expect(col.style.left).toBe('148px');
  expect(row.style.top).toBe('398px');
  expect(addRow.title).toBe('Add row');
  expect(addCol.title).toBe('Add column');
});

it('reuses hidden controls and opens the menu for the current cell after the table moves', () => {
  const { table, hover, layer, buttons, bounds } = mount();
  const [col, row] = buttons;
  bounds.mockReturnValue(new DOMRect(260, 100, 200, 40));
  window.dispatchEvent(new Event('resize'));
  vi.advanceTimersToNextFrame();
  expect(row.style.top).toBe('408px');
  hover(document.body);
  vi.advanceTimersByTime(250);
  expect(layer.hidden).toBe(true);
  const header = table.rows[0].cells[0];
  vi.spyOn(header, 'getBoundingClientRect').mockReturnValue(new DOMRect(100, 0, 100, 40));
  hover(header);
  expect(layer.hidden).toBe(false);
  buttons.forEach((b, i) => expect(layer.children[i]).toBe(b));
  expect(row.title).toBe('Header row actions');
  editor.view.dispatch(editor.state.tr.insert(0, editor.schema.nodes.paragraph.create()));
  vi.advanceTimersToNextFrame();
  col.click();
  const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
  expect(menu.getAttribute('aria-label')).toBe('Column 1');
  menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
});

it.each([
  ['MacIntel', '⌥⌘→', '⌥⇧⌘←', '⌥⌘↑'],
  ['Win32', 'Ctrl+Alt+→', 'Ctrl+Shift+Alt+←', 'Ctrl+Alt+↑'],
])('shows table insertion and movement shortcuts on %s', (platform, insertRight, moveLeft, insertAbove) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  mount();
  const columns = columnItems(editor, 0, 1);
  expect(columns.find(item => item.title === 'Insert right')?.hint).toBe(insertRight);
  expect(columns.find(item => item.title === 'Move left')?.hint).toBe(moveLeft);
  expect(rowItems(editor, 0, 1).find(item => item.title === 'Insert above')?.hint).toBe(insertAbove);
});
