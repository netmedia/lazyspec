// Pure table operations on a ProseMirror `table` node (GFM: header row first, one inline paragraph per cell, no spans).
// Each op returns a new table node (or null = delete the table) plus the cell to put the caret in. `applyTable` commits
// the result as ONE transaction (one undo step). No DOM, no editor: unit-testable against the schema.
import type { Node as PMNode } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';

export type Align = 'left' | 'center' | 'right';
export interface Cell { row: number; col: number }
export interface TableLoc { pos: number; node: PMNode }
export interface OpResult { table: PMNode | null; focus?: Cell }

const isCell = (n: PMNode) => n.type.name === 'tableCell' || n.type.name === 'tableHeader';

/** The innermost table around a resolved position. */
export function findTable(state: EditorState, at = state.selection.$head.pos): (TableLoc & { cell: Cell | null }) | null {
  const $p = state.doc.resolve(at);
  for (let d = $p.depth; d > 0; d--) {
    if ($p.node(d).type.name !== 'table') continue;
    const cell = $p.depth > d + 1 && isCell($p.node(d + 2)) ? { row: $p.index(d), col: $p.index(d + 1) } : null;
    return { pos: $p.before(d), node: $p.node(d), cell };
  }
  return null;
}

/** Plain GFM grid: every row has the same cell count and no cell spans. Anything else gets no table controls. */
export function isPlainTable(t: PMNode): boolean {
  if (!t.childCount) return false;
  const n = t.child(0).childCount;
  let ok = n > 0;
  t.forEach((row) => {
    if (row.childCount !== n) ok = false;
    row.forEach((c) => { if ((c.attrs.colspan ?? 1) !== 1 || (c.attrs.rowspan ?? 1) !== 1) ok = false; });
  });
  return ok;
}

export const rowCount = (t: PMNode) => t.childCount;
export const colCount = (t: PMNode) => (t.childCount ? t.child(0).childCount : 0);

const grid = (t: PMNode): PMNode[][] => {
  const rows: PMNode[][] = [];
  t.forEach((r) => { const cs: PMNode[] = []; r.forEach((c) => cs.push(c)); rows.push(cs); });
  return rows;
};
const build = (t: PMNode, rows: PMNode[][]): PMNode => {
  const rowType = t.child(0).type;
  return t.type.create(t.attrs, rows.map((cs) => rowType.create(null, cs)));
};
/** An empty cell; `like` (the cell above, for new rows) keeps the column's alignment. */
const blank = (like: PMNode | null, header: boolean, t: PMNode): PMNode => {
  const type = t.type.schema.nodes[header ? 'tableHeader' : 'tableCell'];
  return type.createAndFill({ align: like?.attrs.align ?? null })!;
};
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

/** Position of cell (row, col) of the table at `tablePos`, plus the caret position inside it. */
export function cellPos(t: PMNode, tablePos: number, c: Cell): { cell: number; caret: number } {
  let p = tablePos + 1;
  for (let r = 0; r < c.row; r++) p += t.child(r).nodeSize;
  p += 1;
  const row = t.child(c.row);
  for (let i = 0; i < c.col; i++) p += row.child(i).nodeSize;
  return { cell: p, caret: p + 2 };
}

// ── column ops ────────────────────────────────────────────────────────────
/** Insert an empty column so it ends up at index `at` (0..cols). It starts unaligned (`---`), like a new GFM column. */
export function insertColumn(t: PMNode, at: number): OpResult {
  const g = grid(t);
  const col = clamp(at, 0, colCount(t));
  const next = g.map((cs, r) => { const out = cs.slice(); out.splice(col, 0, blank(null, r === 0, t)); return out; });
  return { table: build(t, next), focus: { row: 0, col } };
}

export function deleteColumn(t: PMNode, col: number): OpResult {
  if (colCount(t) <= 1) return { table: null };
  const next = grid(t).map((cs) => cs.filter((_, i) => i !== col));
  return { table: build(t, next), focus: { row: 0, col: Math.min(col, colCount(t) - 2) } };
}

export function moveColumn(t: PMNode, col: number, dir: -1 | 1): OpResult {
  const to = col + dir;
  if (to < 0 || to >= colCount(t)) return { table: t, focus: { row: 0, col } };
  const next = grid(t).map((cs) => { const out = cs.slice(); [out[col], out[to]] = [out[to], out[col]]; return out; });
  return { table: build(t, next), focus: { row: 0, col: to } };
}

/** Column alignment lives on every cell of the column (the serializer reads the first aligned cell). `null` clears it. */
export function setAlign(t: PMNode, col: number, align: Align | null): OpResult {
  const next = grid(t).map((cs) => cs.map((c, i) => (i === col ? c.type.create({ ...c.attrs, align }, c.content, c.marks) : c)));
  return { table: build(t, next), focus: { row: 0, col } };
}

/** The column's current alignment (header cell). */
export const alignOf = (t: PMNode, col: number): Align | null => (t.child(0).maybeChild(col)?.attrs.align as Align | null) ?? null;

// ── row ops (row 0 is the header and never moves, duplicates or disappears) ──
/** Insert an empty body row so it ends up at index `at` (1..rows). */
export function insertRow(t: PMNode, at: number): OpResult {
  const g = grid(t);
  const row = clamp(at, 1, g.length);
  const like = g[Math.min(row, g.length - 1)];
  g.splice(row, 0, like.map((c) => blank(c, false, t)));
  return { table: build(t, g), focus: { row, col: 0 } };
}

export function deleteRow(t: PMNode, row: number): OpResult {
  if (row < 1) return { table: t, focus: { row: 0, col: 0 } };
  const g = grid(t);
  g.splice(row, 1);
  return { table: build(t, g), focus: { row: Math.min(row, g.length - 1), col: 0 } };
}

export function moveRow(t: PMNode, row: number, dir: -1 | 1): OpResult {
  const to = row + dir;
  if (row < 1 || to < 1 || to >= rowCount(t)) return { table: t, focus: { row, col: 0 } };
  const g = grid(t);
  [g[row], g[to]] = [g[to], g[row]];
  return { table: build(t, g), focus: { row: to, col: 0 } };
}

export function duplicateRow(t: PMNode, row: number): OpResult {
  if (row < 1) return { table: t, focus: { row: 0, col: 0 } };
  const g = grid(t);
  g.splice(row + 1, 0, g[row].slice());
  return { table: build(t, g), focus: { row: row + 1, col: 0 } };
}

// ── sort ──────────────────────────────────────────────────────────────────
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

/** "12,400", "€8.50", "-3", "45 %" → number; anything else → null. */
export function asNumber(s: string): number | null {
  const v = s.replace(/[\s€$£¥%]/g, '');
  if (/^[-+]?\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)) return Number(v.replace(/,/g, ''));
  if (/^[-+]?\d+([.,]\d+)?$/.test(v)) return Number(v.replace(',', '.'));
  return null;
}

/** Compare two cell texts: numbers by value, else natural-order text; empty cells are handled by the caller. */
export function compareCells(a: string, b: string): number {
  const x = asNumber(a), y = asNumber(b);
  return x !== null && y !== null ? x - y : collator.compare(a, b);
}

/** Sort the body rows by a column. Empty cells go last in both directions. Stable. One new table = one undo step. */
export function sortRows(t: PMNode, col: number, dir: 'asc' | 'desc'): OpResult {
  const g = grid(t);
  const [head, ...body] = g;
  const text = (r: PMNode[]) => r[col].textContent.trim();
  const sorted = body
    .map((r, i) => ({ r, i, s: text(r) }))
    .sort((a, b) => {
      if (!a.s || !b.s) return a.s === b.s ? a.i - b.i : a.s ? -1 : 1;
      return (dir === 'asc' ? 1 : -1) * compareCells(a.s, b.s) || a.i - b.i;
    })
    .map((x) => x.r);
  return { table: build(t, [head, ...sorted]), focus: { row: 0, col } };
}

// ── commit ────────────────────────────────────────────────────────────────
/** Replace the table at `loc` with the op's result in a single transaction; selection goes to `focus`. */
export function tableTransaction(state: EditorState, loc: TableLoc, res: OpResult): Transaction {
  const tr = closeHistory(state.tr);
  const end = loc.pos + loc.node.nodeSize;
  if (!res.table) {
    const only = state.doc.childCount === 1;
    if (only) tr.replaceWith(loc.pos, end, state.schema.nodes.paragraph.create());
    else tr.delete(loc.pos, end);
    tr.setSelection(TextSelection.near(tr.doc.resolve(clamp(loc.pos, 0, tr.doc.content.size)), -1));
    return tr;
  }
  tr.replaceWith(loc.pos, end, res.table);
  if (res.focus) tr.setSelection(TextSelection.create(tr.doc, cellPos(res.table, loc.pos, res.focus).caret));
  return tr;
}
