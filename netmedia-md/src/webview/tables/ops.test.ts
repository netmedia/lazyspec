// Table ops, sort and TSV/CSV parsing, against the real schema and serializer.
import { describe, it, expect } from 'vitest';
import type { Node as PMNode } from '@tiptap/pm/model';
import { docFromJSON, parse, serialize } from '../markdown/markdown';
import { alignOf, asNumber, colCount, compareCells, deleteColumn, deleteRow, duplicateRow, insertColumn, insertRow, moveColumn, moveRow, setAlign, sortRows } from './ops';
import type { OpResult } from './ops';
import { parseTabular, rowsFromHtml } from './paste';

const SRC = `| Name | Qty |
|:-----|----:|
| b | 10 |
| a | 9 |
|  | 1 |
| c | 100 |`;

const table = (md: string): PMNode => docFromJSON(parse(md)).firstChild!;
const md = (r: OpResult): string => (r.table ? serialize({ type: 'doc', content: [r.table.toJSON()] }).trim() : '');
const col = (m: string, i: number) => m.split('\n').slice(2).map((l) => l.split('|')[i + 1].trim());

describe('table ops', () => {
  it('insert column keeps the header row; the new column is unaligned, the others keep theirs', () => {
    const out = md(insertColumn(table(SRC), 1));
    expect(out.split('\n')[0].split('|').length).toBe(5);
    const delim = out.split('\n')[1].split('|').slice(1, -1).map((c) => c.trim());
    expect(delim[0]).toMatch(/^:-+$/);
    expect(delim[1]).toMatch(/^-+$/);
    expect(delim[2]).toMatch(/^-+:$/);
  });
  it('insert row keeps each column\'s alignment', () => {
    const out = md(insertRow(table(SRC), 1));
    expect(out.split('\n')[1]).toMatch(/^\| *:-+ *\| *-+: *\|$/);
  });
  it('delete column; last column deletes the table', () => {
    expect(md(deleteColumn(table(SRC), 0)).split('\n')[0]).toMatch(/Qty/);
    expect(deleteColumn(table('| a |\n|---|\n| 1 |'), 0).table).toBeNull();
  });
  it('move column', () => expect(md(moveColumn(table(SRC), 0, 1)).split('\n')[0]).toMatch(/Qty.*Name/));
  it('align sets and clears a column', () => {
    const t = setAlign(table(SRC), 0, 'center').table!;
    expect(alignOf(t, 0)).toBe('center');
    expect(md({ table: t })).toMatch(/:-+:/);
    expect(alignOf(setAlign(t, 0, null).table!, 0)).toBeNull();
  });
  it('rows: insert, delete, move, duplicate; header is fixed', () => {
    const t = table(SRC);
    expect(insertRow(t, 1).table!.childCount).toBe(t.childCount + 1);
    expect(insertRow(t, 0).focus!.row).toBe(1);
    expect(deleteRow(t, 0).table).toBe(t);
    expect(deleteRow(t, 2).table!.childCount).toBe(t.childCount - 1);
    expect(col(md(moveRow(t, 2, -1)), 0)).toEqual(['a', 'b', '', 'c']);
    expect(moveRow(t, 1, -1).table).toBe(t);
    expect(duplicateRow(t, 1).table!.childCount).toBe(t.childCount + 1);
  });
  it('keeps a valid GFM header after deleting the last body row', () => {
    const out = md(deleteRow(table('| a |\n|:---|\n| 1 |'), 1));
    expect(out).not.toContain('1');
    expect(table(out).childCount).toBe(1);
    expect(table(out).textContent).toBe('a');
    expect(alignOf(table(out), 0)).toBe('left');
  });
  it('sort: header excluded, numeric aware, empty last, both directions, stable', () => {
    const t = table(SRC);
    expect(col(md(sortRows(t, 0, 'asc')), 0)).toEqual(['a', 'b', 'c', '']);
    expect(col(md(sortRows(t, 0, 'desc')), 0)).toEqual(['c', 'b', 'a', '']);
    expect(col(md(sortRows(t, 1, 'asc')), 1)).toEqual(['1', '9', '10', '100']);
    expect(md(sortRows(t, 0, 'asc')).split('\n')[0]).toContain('Name');
    expect(colCount(sortRows(t, 1, 'desc').table!)).toBe(2);
  });
  it('numbers and natural order', () => {
    expect(asNumber('12,400')).toBe(12400);
    expect(asNumber('€8.50')).toBe(8.5);
    expect(asNumber('Oct 15')).toBeNull();
    expect(compareCells('item 2', 'item 10')).toBeLessThan(0);
    expect(compareCells('9', '10')).toBeLessThan(0);
  });
});

describe('tsv/csv paste', () => {
  it('tab separated', () => expect(parseTabular('a\tb\n1\t2\n3\t4\n')).toEqual([['a', 'b'], ['1', '2'], ['3', '4']]));
  it('Excel/Sheets HTML table: plain-text cells, whitespace collapsed, colspan padded, ragged rows padded', () => {
    const html = '<html><body><!--StartFragment--><table><tr><td>Name</td><td>Note</td><td>Qty</td></tr>'
      + '<tr><td><b>Ana</b></td><td>line one<br>line two</td><td>3</td></tr>'
      + '<tr><td colspan="2">merged</td><td>4</td></tr><tr><td>x</td></tr></table><!--EndFragment--></body></html>';
    expect(rowsFromHtml(html)).toEqual([['Name', 'Note', 'Qty'], ['Ana', 'line one line two', '3'], ['merged', '', '4'], ['x', '', '']]);
  });
  it('HTML: cell markup is never kept (no lists or scripts in GFM cells)', () => {
    const rows = rowsFromHtml('<table><tr><th>a</th><th>b</th></tr><tr><td><ul><li>i</li><li>j</li></ul></td><td><img src=x onerror=alert(1)>ok</td></tr></table>');
    expect(rows).toEqual([['a', 'b'], ['i j', 'ok']]);
  });
  it('HTML without a table, or a single row, is not a table paste', () => {
    expect(rowsFromHtml('<p>hi</p>')).toBeNull();
    expect(rowsFromHtml('<table><tr><td>only</td><td>row</td></tr></table>')).toBeNull();
  });
  it('csv with quotes', () => expect(parseTabular('name,note\nx,"a, b"\ny,"say ""hi"""')).toEqual([['name', 'note'], ['x', 'a, b'], ['y', 'say "hi"']]));
  it('rejects prose, one line, ragged rows, blank lines', () => {
    expect(parseTabular('just one line, with commas')).toBeNull();
    expect(parseTabular('a,b\n1,2,3')).toBeNull();
    expect(parseTabular('a,b\n\n1,2')).toBeNull();
    expect(parseTabular('Well, this is a long sentence with many words in it and so on, yes\nAnother long sentence with many words in it too and so on, no')).toBeNull();
    expect(parseTabular('no separators\nat all')).toBeNull();
  });
});
