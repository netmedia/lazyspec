// Round trips between visible text and Markdown offsets.
import { Schema } from '@tiptap/pm/model';
import type { Node as PMNode } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { sourceMapping } from './sourceMapping';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    p: { group: 'block', content: 'text*' },
    text: { group: 'inline' },
  },
  marks: { bold: {} },
});
const paragraph = (...text: PMNode[]) => schema.node('p', null, text);

describe('Markdown source mapping', () => {
  it('keeps the intervening markup and distinguishes repeated paragraphs by position', () => {
    const p = paragraph(schema.text('A '), schema.text('bold', [schema.mark('bold')]), schema.text(' word.'));
    const doc = schema.node('doc', null, [p, p]);
    const raw = 'A **bold** word.\n\nA **bold** word.\n';
    const map = sourceMapping(doc, raw, [0, raw.lastIndexOf('A ')], 0, false);
    const from = p.nodeSize + 1;
    const matched = map.sourceRange(from, from + 11);
    expect(matched && raw.slice(matched.from, matched.to)).toBe('A **bold** word');
    expect(map.visualRange(matched!.from, matched!.to)).toEqual({ from, to: from + 11 });
  });
  it('counts CRLF offsets inside a multi-line text run and ignores the frontmatter', () => {
    const doc = schema.node('doc', null, [paragraph(schema.text('left\nright'))]);
    const prefix = '---\r\n---\r\n';
    const raw = prefix + 'left\r\nright\r\n';
    const map = sourceMapping(doc, 'left\nright\n', [0], prefix.length, true);
    expect(map.sourceRange(6, 11)).toEqual({ from: prefix.length + 6, to: prefix.length + 11 });
    expect(raw.slice(prefix.length + 6, prefix.length + 11)).toBe('right');
  });
  it('leaves repeated source syntax unmapped when there is no unique position', () => {
    const doc = schema.node('doc', null, [paragraph(schema.text('same'))]);
    const map = sourceMapping(doc, '[same](same)', [0], 0, false);
    expect(map.sourceRange(1, 5)).toBeUndefined();
  });
});
