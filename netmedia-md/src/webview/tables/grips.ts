// Pointer controls for the active table cell's row and column, plus compact append buttons at the table edges.
import type { Editor } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import { colCount, findTable, insertColumn, insertRow, isPlainTable, rowCount } from './ops';
import { columnItems, openMenu, rowItems, runOp, selectLine } from './menu';

const GRACE_MS = 250;
const HIT = 24;
const GAP = 2;

function button(cls: string, label: string, text = ''): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.tabIndex = -1;
  b.className = cls;
  b.setAttribute('aria-label', label);
  b.title = label;
  if (text) b.textContent = text;
  b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the editor's focus and selection
  return b;
}

export function tableGrips(editor: Editor) {
  const layer = document.createElement('div');
  layer.className = 'md-tbl-ui';
  let cell: HTMLTableCellElement | null = null;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let raf = 0;

  const hide = () => { clearTimeout(hideTimer); hideTimer = undefined; cell = null; layer.replaceChildren(); };

  function place(el: HTMLElement, x: number, y: number) {
    const maxX = document.documentElement.clientWidth - HIT;
    el.style.left = `${Math.max(0, Math.min(x, maxX)) + window.scrollX}px`;
    el.style.top = `${y + window.scrollY}px`;
    layer.append(el);
  }

  function render() {
    raf = 0;
    layer.replaceChildren();
    const table = cell?.closest('table');
    if (!cell?.isConnected || !table || !editor.isEditable) return hide();
    const f = findTable(editor.state, editor.view.posAtDOM(cell, 0));
    if (!f?.cell || !isPlainTable(f.node)) return hide();
    const { col, row } = f.cell;
    const box = (table.closest('.tableWrapper') ?? table).getBoundingClientRect();
    const tb = table.getBoundingClientRect();
    const r = cell.getBoundingClientRect();
    const colLeft = Math.max(r.left, box.left);
    const colRight = Math.min(r.right, box.right);
    if (colRight > colLeft) {
      const label = `Column ${col + 1}`;
      const g = button('md-tbl-grip col', `${label} actions`, '⋯');
      g.addEventListener('click', () => {
        selectLine(editor, f.pos, 'col', col);
        openMenu(editor, columnItems(editor, f.pos, col), g.getBoundingClientRect(), label);
      });
      place(g, (colLeft + colRight - HIT) / 2, tb.top - HIT / 2);
    }
    const label = row === 0 ? 'Header row' : `Row ${row}`;
    const g = button('md-tbl-grip', `${label} actions`, '⋮');
    g.addEventListener('click', () => {
      selectLine(editor, f.pos, 'row', row);
      openMenu(editor, rowItems(editor, f.pos, row), g.getBoundingClientRect(), label);
    });
    const rightRoom = document.documentElement.clientWidth - box.right;
    place(g, box.left - HIT - GAP, r.top + (r.height - HIT) / 2);

    const addCol = button('md-tbl-add col', 'Add column', '+');
    addCol.addEventListener('click', () => { runOp(editor, f.pos, (t) => insertColumn(t, colCount(t))); });
    const fitsRight = rightRoom >= HIT + GAP;
    place(addCol, fitsRight ? box.right + GAP : box.right - HIT, fitsRight ? tb.top + (tb.height - HIT) / 2 : tb.bottom + GAP);
    const addRow = button('md-tbl-add row', 'Add row', '+');
    addRow.addEventListener('click', () => { runOp(editor, f.pos, (t) => insertRow(t, rowCount(t))); });
    place(addRow, (box.left + box.right - HIT) / 2, tb.bottom + GAP);
  }
  const schedule = () => { if (!raf) raf = requestAnimationFrame(render); };

  const onMove = (e: MouseEvent) => {
    const t = e.target as Element | null;
    if (!t || !editor.isEditable || t.closest('.md-handle')) return hide();
    if (layer.contains(t) || document.body.querySelector(':scope > .md-tbl-menu, :scope > .md-ask')) { clearTimeout(hideTimer); hideTimer = undefined; return; }
    const next = editor.view.dom.contains(t) ? t.closest<HTMLTableCellElement>('td, th') : null;
    if (next) {
      clearTimeout(hideTimer);
      hideTimer = undefined;
      if (next !== cell) { cell = next; schedule(); }
    } else if (cell && !hideTimer) hideTimer = setTimeout(hide, GRACE_MS);
  };

  return new Plugin({
    view() {
      document.body.append(layer);
      document.addEventListener('mousemove', onMove, { passive: true });
      document.addEventListener('mouseleave', hide);
      window.addEventListener('resize', schedule);
      document.addEventListener('scroll', schedule, { capture: true, passive: true }); // the table wrapper scrolls sideways
      return {
        update(view, previous) { if (cell && view.state.doc !== previous.doc) schedule(); },
        destroy() {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseleave', hide);
          window.removeEventListener('resize', schedule);
          document.removeEventListener('scroll', schedule, true);
          hide();
          cancelAnimationFrame(raf);
          layer.remove();
        },
      };
    },
  });
}
