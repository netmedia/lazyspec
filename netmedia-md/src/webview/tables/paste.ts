// Paste of a copied table becomes a GFM table (first row = header), only into an empty top-level paragraph.
// - HTML with a <table> (Excel, Numbers, Google Sheets, web pages): cells taken as plain text from an inert DOMParser
//   document (never inserted as HTML), colspans padded, so a cell can never hold lists or paragraphs GFM can't store.
// - Otherwise TSV/CSV plain text, conservatively: ≥2 lines, ≥2 columns, same column count, short cells.
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';

const MAX_CELL_WORDS = 8;

/** Minimal RFC 4180 line parser for one delimiter. Returns null on an unterminated quote. */
function splitLine(line: string, sep: string): string[] | null {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) {
      if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch;
    } else if (ch === '"' && !cur.trim()) { q = true; cur = ''; } else if (ch === sep) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (q) return null;
  out.push(cur);
  return out.map((c) => c.trim());
}

/** Rows of cells when `text` is clearly tabular, else null. */
export function parseTabular(text: string): string[][] | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  if (lines.length < 2 || lines.some((l) => !l.trim())) return null;
  for (const sep of ['\t', ',']) {
    const rows = lines.map((l) => splitLine(l, sep));
    if (rows.some((r) => !r)) continue;
    const n = rows[0]!.length;
    if (n < 2 || rows.some((r) => r!.length !== n)) continue;
    const cells = rows.flat() as string[];
    if (cells.some((c) => c.split(/\s+/).filter(Boolean).length > MAX_CELL_WORDS)) continue;
    return rows as string[][];
  }
  return null;
}

/** A cell's text on one line: line breaks and block boundaries become spaces (edits the inert parsed copy only). */
const cellText = (c: Element) => {
  c.querySelectorAll('br, p, div, li, tr').forEach((b) => b.after(' '));
  return (c.textContent ?? '').replace(/\s+/g, ' ').trim();
};

/** Rows of plain-text cells from the first <table> in clipboard HTML; null without one, or with fewer than 2 rows. */
export function rowsFromHtml(html: string): string[][] | null {
  if (!/<table[\s>]/i.test(html)) return null;
  const t = new DOMParser().parseFromString(html, 'text/html').querySelector('table');
  if (!t) return null;
  const rows = Array.from(t.rows, (r) => Array.from(r.cells).flatMap((c) => [cellText(c), ...Array<string>(Math.max(0, c.colSpan - 1)).fill('')]));
  const kept = rows.filter((r) => r.length);
  if (kept.length < 2) return null;
  const n = Math.max(...kept.map((r) => r.length));
  return kept.map((r) => [...r, ...Array<string>(n - r.length).fill('')]);
}

export function tableFromRows(schema: Schema, rows: string[][]): PMNode {
  const n = schema.nodes;
  const cell = (type: 'tableHeader' | 'tableCell', s: string) =>
    n[type].create(null, n.paragraph.create(null, s ? schema.text(s) : undefined));
  return n.table.create(null, rows.map((r, i) => n.tableRow.create(null, r.map((s) => cell(i === 0 ? 'tableHeader' : 'tableCell', s)))));
}

export const tablePaste = () => new Plugin({
  props: {
    handlePaste(view, e) {
      const cd = e.clipboardData;
      const text = cd?.getData('text/plain') ?? '';
      const html = cd?.getData('text/html') ?? '';
      const { $from, empty } = view.state.selection;
      // only into an empty top-level paragraph: never inside a table, list, quote or code block
      if (!empty || $from.depth !== 1 || $from.parent.type.name !== 'paragraph' || $from.parent.content.size) return false;
      const rows = /<table[\s>]/i.test(html) ? rowsFromHtml(html) : text ? parseTabular(text) : null;
      if (!rows) return false;
      const table = tableFromRows(view.state.schema, rows);
      const last = $from.after() === view.state.doc.content.size; // keep a paragraph to type into after the table
      const tr = view.state.tr.replaceWith($from.before(), $from.after(), last ? [table, view.state.schema.nodes.paragraph.create()] : table);
      tr.setSelection(TextSelection.near(tr.doc.resolve($from.before() + 4)));
      view.dispatch(tr.scrollIntoView());
      return true;
    },
  },
});
