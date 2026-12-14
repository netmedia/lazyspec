// Clipboard formatting and overlap checks for annotation context.
import { describe, expect, it } from 'vitest';
import type { BookmarkAnchor } from '../../protocol';
import { docFromJSON, parse } from '../markdown/markdown';
import { annotationAt, annotationRange, indexBlocks } from './anchors';
import { annotationNote, appendAiNotes, intersects, selectedAnnotations } from './aiContext';

const anchor: BookmarkAnchor = {
  id: 'one', index: 0, offset: 3, preview: 'A preview',
  fingerprint: { block: 1, before: null, after: null },
};

describe('AI clipboard notes', () => {
  it('uses half-open positions for text ranges and selected elements', () => {
    const selection = { from: 6, to: 10 };
    expect(intersects({ from: 2, to: 6 }, selection)).toBe(false);
    expect(intersects({ from: 5, to: 7 }, selection)).toBe(true);
    expect(intersects({ from: 6, to: 7 }, selection)).toBe(true); // Inline image.
    expect(intersects({ from: 7, to: 7 }, selection)).toBe(false);
    expect(intersects({ from: 10, to: 20 }, selection)).toBe(false);
  });

  it('filters actual text selectors and an image element anchor', () => {
    const doc = docFromJSON(parse('One two three.\n\n![example](image.png)\n'));
    const work = indexBlocks(doc);
    let next = work.next();
    while (!next.done) next = work.next();
    const index = next.value;
    const text = annotationAt(index, 'word', 5, 8)!;
    const imagePos = index.blocks[1].pos + 1;
    const image = annotationAt(index, 'image', imagePos, imagePos, true)!;
    expect(text.quote?.exact).toBe('two');
    expect(image.element?.kind).toBe('image');
    const matches = (from: number, to: number) => selectedAnnotations([text, image], [{ from, to }],
      item => annotationRange(item, index)).map(item => item.anchor.id);
    expect(matches(2, 5)).toEqual([]);
    expect(matches(7, 9)).toEqual(['word']);
    expect(matches(imagePos, imagePos + 1)).toEqual(['image']);
    expect(matches(7, imagePos + 1)).toEqual(['word', 'image']);
  });

  it('includes author, date, comment status, and only the latest reply', () => {
    const annotation = annotationNote({
      anchor: { ...anchor, type: 'comment', name: 'Audio', note: 'First line\nSecond line', status: 'resolved',
        quote: { type: 'TextQuoteSelector', exact: 'Read\nthis', prefix: '', suffix: '' },
        replies: [
          { author: 'Kris', date: '2026-03-01T10:00:00Z', text: 'Old reply' },
          { author: 'Mika', date: '2026-03-02T10:00:00Z', text: 'Fixed' },
        ] },
      range: { from: 2, to: 3 }, line: 12, author: 'Sam', created: '2026-02-28T10:00:00Z',
    });
    expect(appendAiNotes('@doc.md#L11-L12', [annotation])).toBe(
      '@doc.md#L11-L12\n\nNotes on this section (netmedia.md):\n' +
      '- [comment] Audio — "Read this" (L12) · Sam · 2026-02-28 · resolved\n' +
      '  First line\n  Second line\n  Latest reply (Mika · 2026-03-02): Fixed');
  });

  it('caps the quote and note body and preserves a copy with no notes byte for byte', () => {
    const base = '@doc.md#L3\r\n\r\nSome **Markdown**\r\n';
    const note = annotationNote({ anchor: { ...anchor, type: 'todo', name: 'Trim',
      preview: 'x'.repeat(100), note: 'y'.repeat(550) }, range: { from: 1, to: 2 }, line: 3 });
    expect(note.markdown).toBe(`- [todo] Trim — "${'x'.repeat(79)}…" (L3) · open\n  ${'y'.repeat(499)}…`);
    expect(appendAiNotes(base, [])).toBe(base);
  });
});
