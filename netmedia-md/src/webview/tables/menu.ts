// Table menus: builds the row / column action lists and opens them in the shared Popup (menus/popup.ts).
// Used by the hover grips, the right-click menu and the keyboard shortcut, so every path runs the same actions.
import { shortcutLabel } from '../shortcuts';
import type { Editor } from '@tiptap/core';
import { CellSelection } from '@tiptap/pm/tables';
import { Popup, closeOnOutside } from '../menus/popup';
import type { PopItem } from '../menus/popup';
import { alignOf, cellPos, colCount, deleteColumn, deleteRow, duplicateRow, findTable, insertColumn, insertRow, isPlainTable, moveColumn, moveRow, rowCount, setAlign, sortRows, tableTransaction } from './ops';
import type { Align, OpResult, TableLoc } from './ops';

type Op = (t: TableLoc['node']) => OpResult;

/** Run an op on the table at `pos` as one transaction (one undo step). */
export function runOp(editor: Editor, pos: number, op: Op): boolean {
  const { state, view } = editor;
  const node = state.doc.nodeAt(pos);
  if (node?.type.name !== 'table') return false;
  const tr = tableTransaction(state, { pos, node }, op(node));
  view.dispatch(tr.scrollIntoView());
  view.focus();
  return true;
}

export function columnItems(editor: Editor, pos: number, col: number, prefix = ''): PopItem[] {
  const t = editor.state.doc.nodeAt(pos);
  if (t?.type.name !== 'table') return [];
  const al = alignOf(t, col);
  const run = (op: Op) => () => { runOp(editor, pos, op); };
  const aligned = (a: Align): PopItem => ({
    section: `${prefix}Align`, title: a[0].toUpperCase() + a.slice(1), current: al === a, checked: al === a,
    run: run((n) => setAlign(n, col, al === a ? null : a)),
  });
  return [
    { section: 'Column', title: 'Insert left', hint: shortcutLabel('Mod+Alt+ArrowLeft'), run: run((n) => insertColumn(n, col)) },
    { section: 'Column', title: 'Insert right', hint: shortcutLabel('Mod+Alt+ArrowRight'), run: run((n) => insertColumn(n, col + 1)) },
    ...(col > 0 ? [{ section: 'Column', title: 'Move left', hint: shortcutLabel('Mod+Alt+Shift+ArrowLeft'), run: run((n) => moveColumn(n, col, -1)) }] : []),
    ...(col < colCount(t) - 1 ? [{ section: 'Column', title: 'Move right', hint: shortcutLabel('Mod+Alt+Shift+ArrowRight'), run: run((n) => moveColumn(n, col, 1)) }] : []),
    aligned('left'), aligned('center'), aligned('right'),
    ...(rowCount(t) > 2 ? [
      { section: `${prefix}Sort`, title: 'Sort A → Z', run: run((n) => sortRows(n, col, 'asc')) },
      { section: `${prefix}Sort`, title: 'Sort Z → A', run: run((n) => sortRows(n, col, 'desc')) },
    ] : []),
    { section: `${prefix}Delete`, title: colCount(t) === 1 ? 'Delete table' : 'Delete column', run: run((n) => deleteColumn(n, col)) },
  ];
}

export function rowItems(editor: Editor, pos: number, row: number, prefix = ''): PopItem[] {
  const t = editor.state.doc.nodeAt(pos);
  if (t?.type.name !== 'table') return [];
  const run = (op: Op) => () => { runOp(editor, pos, op); };
  const items: PopItem[] = [];
  if (row > 0) items.push({ section: `${prefix}Insert`, title: 'Insert above', hint: shortcutLabel('Mod+Alt+ArrowUp'), run: run((n) => insertRow(n, row)) });
  items.push({ section: `${prefix}Insert`, title: 'Insert below', hint: shortcutLabel('Mod+Alt+ArrowDown'), run: run((n) => insertRow(n, row + 1)) });
  if (row > 0) {
    if (row > 1) items.push({ section: `${prefix}Move`, title: 'Move up', hint: shortcutLabel('Mod+Alt+Shift+ArrowUp'), run: run((n) => moveRow(n, row, -1)) });
    if (row < rowCount(t) - 1) items.push({ section: `${prefix}Move`, title: 'Move down', hint: shortcutLabel('Mod+Alt+Shift+ArrowDown'), run: run((n) => moveRow(n, row, 1)) });
    if (prefix) items.push({ section: 'Row', title: 'Select row', run: () => {
      selectLine(editor, pos, 'row', row);
      editor.view.focus();
    } });
    items.push({ section: 'Row', title: 'Duplicate', run: run((n) => duplicateRow(n, row)) });
    items.push({ section: `${prefix}Delete`, title: 'Delete row', hint: '⌫', run: run((n) => deleteRow(n, row)) });
  }
  return items;
}

/** Open `items` as a menu at `anchor`; picking closes it first. Escape returns focus to the editor. */
export function openMenu(editor: Editor, items: PopItem[], anchor: DOMRect, label: string): Popup | null {
  if (!items.length) return null;
  const pop = new Popup('md-tbl-menu', 'menu', label);
  pop.setItems(items.map((it) => ({ ...it, run: () => { pop.close(); it.run(); } })));
  pop.el.addEventListener('keydown', (e) => {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if ((e.key === 'Backspace' || e.key === 'Delete') && removeSelectedRow(editor)) {
      e.preventDefault();
      e.stopPropagation();
      pop.close();
    }
  });
  closeOnOutside(pop);
  pop.place(anchor);
  pop.focus(editor.view.dom);
  return pop;
}

/** Select the whole column / row (CellSelection) so the user sees what the menu acts on. */
export function selectLine(editor: Editor, pos: number, kind: 'row' | 'col', i: number) {
  const t = editor.state.doc.nodeAt(pos);
  if (t?.type.name !== 'table') return;
  const $c = editor.state.doc.resolve(cellPos(t, pos, kind === 'row' ? { row: i, col: 0 } : { row: 0, col: i }).cell);
  const sel = kind === 'row' ? CellSelection.rowSelection($c) : CellSelection.colSelection($c);
  editor.view.dispatch(editor.state.tr.setSelection(sel));
}

/** A whole body row is structural; a partial cell selection keeps the standard clear-cells behavior. */
export function removeSelectedRow(editor: Editor): boolean {
  const { state } = editor;
  const s = state.selection;
  if (!(s instanceof CellSelection) || !s.isRowSelection() || s.$anchorCell.parent !== s.$headCell.parent) return false;
  const f = findTable(state, s.$headCell.pos + 2);
  if (!f?.cell || !isPlainTable(f.node) || f.cell.row === 0) return false;
  const { row } = f.cell;
  return runOp(editor, f.pos, (t) => deleteRow(t, row));
}
