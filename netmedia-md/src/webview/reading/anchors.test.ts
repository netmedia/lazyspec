// Viewport queries retain document order across overlapping cells and the last-block reading fallback.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { captureReadingPosition, firstViewportParagraph, VisibleParagraphs, visibleBlockIndex } from './anchors';

it('keeps the first intersecting paragraph in DOM order as cells enter, leave and reenter', () => {
  const root = document.createElement('div');
  const nodes = Array.from({ length: 31 }, () => root.appendChild(document.createElement('p')));
  const visible = new VisibleParagraphs();
  const expected = new Set<HTMLElement>();
  for (let i = 0; i < nodes.length * 3; i++) {
    const node = nodes[(i * 13) % nodes.length];
    const inside = i % 3 !== 0;
    visible.set(node, inside);
    visible.set(node, inside);
    if (inside) expected.add(node);
    else expected.delete(node);
    expect(visible.first).toBe(nodes.find(p => expected.has(p)) ?? null);
  }
  for (const p of nodes) visible.set(p, false);
  expect(visible.first).toBeNull();
});

it('reports the end sentinel for sync but saves the last block and offset below the editor', () => {
  const editor = new Editor({ element: document.createElement('div'), extensions: extensions(), content: '<p>A</p><p>B</p>' });
  try {
    const { children } = editor.view.dom;
    vi.spyOn(children[0], 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -30, 200, 10));
    vi.spyOn(children[1], 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -10, 200, 14));
    expect(visibleBlockIndex(children)).toBe(2);
    expect(captureReadingPosition(editor.view)).toMatchObject({ block: 1, offset: 10 });
    expect(visibleBlockIndex(document.createElement('div').children)).toBe(0);
  } finally {
    editor.destroy();
  }
});

it.each(['table', 'toc'] as const)('matches a full viewport scan deep inside a long %s', kind => {
  const root = document.createElement('div');
  let offset = 0;
  let reads = 0;
  const place = (node: Element, y: number, height: number) => {
    vi.spyOn(node, 'getBoundingClientRect').mockImplementation(() => {
      reads++;
      return new DOMRect(0, y - offset, 200, height);
    });
  };
  const n = 600;
  const container = root.appendChild(document.createElement(kind === 'table' ? 'table' : 'nav'));
  const rows = container.appendChild(document.createElement(kind === 'table' ? 'tbody' : 'ul'));
  place(container, 0, 20 * n);
  place(rows, 0, 20 * n);
  for (let i = 0; i < n; i++) {
    const row = rows.appendChild(document.createElement(kind === 'table' ? 'tr' : 'li'));
    place(row, 20 * i, 20);
    const columns = kind === 'table'
      ? [row.appendChild(document.createElement('td')), row.appendChild(document.createElement('td'))]
      : [row];
    columns.forEach((column, j) => {
      const p = column.appendChild(document.createElement('p'));
      place(p, 20 * i + j, i % 7 === 0 && !j ? 0 : 18);
    });
  }
  const paragraphs = [...root.querySelectorAll('p')];
  for (offset of [-230, -20, 0, 6127, 10185, 12100]) {
    const expected = paragraphs.find(p => {
      const rect = p.getBoundingClientRect();
      return rect.height > 0 && rect.bottom > 56 && rect.top < 250;
    }) ?? null;
    reads = 0;
    expect(firstViewportParagraph(root, 56, 250)).toBe(expected);
    expect(reads).toBeLessThan(30);
  }
  vi.restoreAllMocks();
});

it('preserves DOM order for a visible paragraph inside an earlier row-spanning cell', () => {
  const root = document.createElement('div');
  const table = root.appendChild(document.createElement('table'));
  const tbody = table.createTBody();
  for (let i = 0; i < 10; i++) {
    const row = tbody.insertRow();
    const cell = row.insertCell();
    const p = cell.appendChild(document.createElement('p'));
    const rect = new DOMRect(0, i * 20, 200, 20);
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(rect);
    vi.spyOn(p, 'getBoundingClientRect').mockReturnValue(i ? rect : new DOMRect(0, 98, 80, 16));
  }
  tbody.rows[0].cells[0].rowSpan = 8;
  vi.spyOn(table, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 200));
  expect(firstViewportParagraph(root, 100, 160)).toBe(tbody.rows[0].querySelector('p'));
  vi.restoreAllMocks();
});
