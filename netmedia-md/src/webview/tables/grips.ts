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

  const colGrip = button('md-tbl-grip col', 'Column actions', '⋯');
  const rowGrip = button('md-tbl-grip', 'Row actions', '⋮');
  const addCol = button('md-tbl-add col', 'Add column', '+');
  const addRow = button('md-tbl-add row', 'Add row', '+');
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);

  function schedule() { if (cell && !raf) raf = requestAnimationFrame(render); }

  function hide() {
    clearTimeout(hideTimer);
    hideTimer = undefined;
    cancelAnimationFrame(raf);
    raf = 0;
    cell = null;
    observer?.disconnect();
    if (!layer.hidden) layer.hidden = true;
  }

  function labelGrip(grip: HTMLButtonElement, label: string) {
    const title = `${label} actions`;
    if (grip.title === title) return;
    grip.title = title;
    grip.setAttribute('aria-label', title);
  }

  function render() {
    raf = 0;
    const table = cell?.closest('table');
    if (!cell?.isConnected || !table || !editor.isEditable) return hide();
    const f = findTable(editor.state, editor.view.posAtDOM(cell, 0));
    if (!f?.cell || !isPlainTable(f.node)) return hide();
    const { pos } = f;
    const { col, row } = f.cell;
    const tb = table.getBoundingClientRect();
    const box = table.closest('.tableWrapper')?.getBoundingClientRect() ?? tb;
    const r = cell.getBoundingClientRect();
    const width = document.documentElement.clientWidth;
    const { scrollX, scrollY } = window;
    function place(el: HTMLElement, x: number, y: number) {
      el.style.left = `${Math.max(0, Math.min(x, width - HIT)) + scrollX}px`;
      el.style.top = `${y + scrollY}px`;
    }

    const colLeft = Math.max(r.left, box.left);
    const colRight = Math.min(r.right, box.right);
    colGrip.style.display = colRight > colLeft ? '' : 'none';
    if (colRight > colLeft) {
      const label = `Column ${col + 1}`;
      labelGrip(colGrip, label);
      colGrip.onclick = () => {
        selectLine(editor, pos, 'col', col);
        openMenu(editor, columnItems(editor, pos, col), colGrip.getBoundingClientRect(), label);
      };
      place(colGrip, (colLeft + colRight - HIT) / 2, tb.top - HIT / 2);
    }
    const label = row === 0 ? 'Header row' : `Row ${row}`;
    labelGrip(rowGrip, label);
    rowGrip.onclick = () => {
      selectLine(editor, pos, 'row', row);
      openMenu(editor, rowItems(editor, pos, row), rowGrip.getBoundingClientRect(), label);
    };
    const rightRoom = width - box.right;
    place(rowGrip, box.left - HIT - GAP, r.top + (r.height - HIT) / 2);

    addCol.onclick = () => { runOp(editor, pos, (t) => insertColumn(t, colCount(t))); };
    const fitsRight = rightRoom >= HIT + GAP;
    place(addCol, fitsRight ? box.right + GAP : box.right - HIT, fitsRight ? tb.top + (tb.height - HIT) / 2 : tb.bottom + GAP);
    addRow.onclick = () => { runOp(editor, pos, (t) => insertRow(t, rowCount(t))); };
    place(addRow, (box.left + box.right - HIT) / 2, tb.bottom + GAP);
    if (!layer.hasChildNodes()) layer.append(colGrip, rowGrip, addCol, addRow);
    if (layer.hidden) layer.hidden = false;
  }

  const onMove = (e: MouseEvent) => {
    const t = e.target as Element | null;
    if (!t || !editor.isEditable || t.closest('.md-handle')) return hide();
    if (layer.contains(t) || document.body.querySelector(':scope > .md-tbl-menu, :scope > .md-ask')) { clearTimeout(hideTimer); hideTimer = undefined; return; }
    const next = editor.view.dom.contains(t) ? t.closest<HTMLTableCellElement>('td, th') : null;
    if (next) {
      clearTimeout(hideTimer);
      hideTimer = undefined;
      if (next !== cell) {
        cell = next;
        observer?.disconnect();
        observer?.observe(next);
        const table = next.closest('table');
        if (table) observer?.observe(table);
        const wrapper = table?.closest('.tableWrapper');
        if (wrapper) observer?.observe(wrapper);
        observer?.observe(document.body); // content above the table can move it
        schedule();
      }
    } else if (cell && !hideTimer) hideTimer = setTimeout(hide, GRACE_MS);
  };

  return new Plugin({
    view(view) {
      layer.hidden = true;
      document.body.append(layer);
      document.addEventListener('mousemove', onMove, { passive: true });
      document.addEventListener('mouseleave', hide);
      window.addEventListener('resize', schedule);
      // Page scrolling carries the absolute controls with their cell. A wrapper scroll changes clipping.
      const onScroll = (e: Event) => {
        if (cell && e.target instanceof Element && e.target.contains(cell)) schedule();
      };
      view.dom.addEventListener('scroll', onScroll, { capture: true, passive: true });
      view.dom.addEventListener('load', schedule, true);
      window.addEventListener('md-settings', schedule);
      document.fonts?.addEventListener('loadingdone', schedule);
      return {
        update(view, previous) {
          if (!cell) return;
          if (!view.editable) hide();
          else if (view.state.doc !== previous.doc) schedule();
        },
        destroy() {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseleave', hide);
          window.removeEventListener('resize', schedule);
          view.dom.removeEventListener('scroll', onScroll, true);
          view.dom.removeEventListener('load', schedule, true);
          window.removeEventListener('md-settings', schedule);
          document.fonts?.removeEventListener('loadingdone', schedule);
          hide();
          layer.remove();
        },
      };
    },
  });
}
