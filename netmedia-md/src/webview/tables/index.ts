// Table tooling for the editor: hover grips + "+" bars, row/column menus (grips, right-click, keyboard), and table paste. Editor-only (needs a view): registered in main.ts, never in the shared schema list.
import { Extension } from '@tiptap/core';
import type { AnyExtension, Editor } from '@tiptap/core';
import { Plugin, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { tableGrips } from './grips';
import { columnItems, openMenu, removeSelectedRow, rowItems, runOp } from './menu';
import { cellPos, colCount, findTable, insertColumn, insertRow, isPlainTable, moveColumn, moveRow, rowCount } from './ops';
import { tablePaste } from './paste';
import { BLOCK_MENU_EVENT } from '../blocks/handle';

/** The table and cell that hold the caret (or the head cell of a cell selection). */
function caretCell(state: EditorState) {
  const s = state.selection;
  const f = findTable(state, s instanceof CellSelection ? s.$headCell.pos + 2 : s.$head.pos);
  return f?.cell && isPlainTable(f.node) ? { pos: f.pos, ...f.cell } : null;
}

/** Row + column actions for one cell, as the right-click / keyboard menu. */
function cellMenu(editor: Editor, at: DOMRect, c = caretCell(editor.state)) {
  if (!c) return false;
  const items = [...columnItems(editor, c.pos, c.col, 'Column · '), ...rowItems(editor, c.pos, c.row, 'Row · ')];
  items.push({ section: 'Table', title: 'Block options…', run: () => {
    editor.view.dom.dispatchEvent(new CustomEvent(BLOCK_MENU_EVENT, { detail: at }));
  } });
  openMenu(editor, items, at, 'Table actions');
  return true;
}

const TableTools = Extension.create({
  name: 'tableTools',
  priority: 201, // Handle table keys before the block and list shortcuts.
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      tablePaste(),
      tableGrips(editor),
      new Plugin({
        props: {
          handleDOMEvents: {
            contextmenu(view, e) {
              if (!view.editable) return false;
              const hit = (e.target as Element).closest?.('td, th');
              if (!hit || !view.dom.contains(hit)) return false;
              const f = findTable(view.state, view.posAtDOM(hit, 0));
              if (!f || !f.cell || !isPlainTable(f.node)) return false;
              const { cell, caret } = cellPos(f.node, f.pos, f.cell);
              const s = view.state.selection;
              const inside = s instanceof CellSelection && s.ranges.some(({ $from }) => $from.pos === cell + 1);
              if (!inside) editor.commands.setTextSelection(caret);
              e.preventDefault();
              return cellMenu(editor, new DOMRect(e.clientX, e.clientY, 0, 0), { pos: f.pos, ...f.cell });
            },
          },
        },
      }),
    ];
  },
  addKeyboardShortcuts() {
    const insert = (kind: 'row-above' | 'row-below' | 'col-left' | 'col-right') => () => {
      const c = caretCell(this.editor.state);
      if (!c) return false;
      if (kind.startsWith('row')) {
        if (kind === 'row-above' && c.row === 0) return true; // the header stays first
        runOp(this.editor, c.pos, (t) => insertRow(t, c.row + (kind === 'row-below' ? 1 : 0)));
      } else runOp(this.editor, c.pos, (t) => insertColumn(t, c.col + (kind === 'col-right' ? 1 : 0)));
      return true;
    };
    // Move the caret's column / row; the caret travels with it. The header row never moves.
    const move = (axis: 'col' | 'row', dir: -1 | 1) => () => {
      const c = caretCell(this.editor.state);
      if (!c) return false;
      if (axis === 'col') {
        return runOp(this.editor, c.pos, (t) => {
          const to = Math.min(Math.max(c.col + dir, 0), colCount(t) - 1);
          return { ...moveColumn(t, c.col, dir), focus: { row: c.row, col: to } };
        });
      }
      if (c.row === 0) return true;
      return runOp(this.editor, c.pos, (t) => {
        const to = c.row + dir;
        if (to < 1 || to >= rowCount(t)) return { table: t, focus: { row: c.row, col: c.col } };
        return { ...moveRow(t, c.row, dir), focus: { row: to, col: c.col } };
      });
    };
    const menu = () => {
      const c = caretCell(this.editor.state);
      if (!c) return false;
      const r = this.editor.view.coordsAtPos(this.editor.state.selection.$head.pos);
      return cellMenu(this.editor, new DOMRect(r.left, r.top, 0, r.bottom - r.top));
    };
    const editor = this.editor;
    const leave = () => {
      const c = caretCell(editor.state);
      if (!c) return false;
      const { state, view } = editor;
      const table = state.doc.nodeAt(c.pos)!;
      const $end = state.doc.resolve(c.pos + table.nodeSize);
      const next = Selection.findFrom($end, 1, true);
      if (next && !findTable(state, next.head)) {
        view.dispatch(state.tr.setSelection(next).scrollIntoView());
        return true;
      }
      const paragraph = state.schema.nodes.paragraph;
      if (!$end.parent.canReplaceWith($end.index(), $end.index(), paragraph)) return false;
      const tr = state.tr.insert($end.pos, paragraph.create());
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $end.pos + 1)).scrollIntoView());
      return true;
    };
    return {
      'Mod-Enter': leave,
      Backspace: () => removeSelectedRow(editor),
      Delete: () => removeSelectedRow(editor),
      'Mod-Alt-ArrowUp': insert('row-above'),
      'Mod-Alt-ArrowDown': insert('row-below'),
      'Mod-Alt-ArrowLeft': insert('col-left'),
      'Mod-Alt-ArrowRight': insert('col-right'),
      'Mod-Alt-Shift-ArrowLeft': move('col', -1),
      'Mod-Alt-Shift-ArrowRight': move('col', 1),
      'Mod-Alt-Shift-ArrowUp': move('row', -1),
      'Mod-Alt-Shift-ArrowDown': move('row', 1),
      'Shift-F10': menu,
      ContextMenu: menu,
    };
  },
});

export const tableExtensions = (): AnyExtension[] => [TableTools];
