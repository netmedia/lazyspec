// Exercise Web Annotation text and element selectors on actual Word View nodes, including Unicode and nested targets.
import { EditorState } from '@tiptap/pm/state';
import { getSchema } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { expect, it } from 'vitest';
import { isBookmarkAnchor } from '../../protocol';
import { extensions } from '../markdown/schema';
import { annotationAt, annotationRange, indexBlocks, relocateBookmark, sameAnchor } from './anchors';

const schema = getSchema(extensions());
const p = (text: string) => schema.node('paragraph', null, text ? schema.text(text) : undefined);
function index(...blocks: PMNode[]) {
  const gen = indexBlocks(schema.node('doc', null, blocks));
  let result = gen.next();
  while (!result.done) result = gen.next();
  return result.value;
}

it('captures Unicode code-point offsets and relocates cross-block selections with exact text and context', () => {
  const doc = index(p('Before 😀 beta'), p('Finish here'));
  const from = 1 + 'Before 😀 '.length, to = doc.blocks[1].pos + 1 + 'Finish'.length;
  const anchor = annotationAt(doc, 'test', from, to)!;
  expect(anchor).toMatchObject({ quote: { exact: 'beta\nFinish', prefix: 'Before 😀 ', suffix: ' here' }, position: { start: 9, end: 20 } });
  expect(isBookmarkAnchor(anchor)).toBe(true);
  expect(annotationRange(anchor, doc)).toEqual({ from, to, node: false });
  const shifted = index(p('New'), p('Before 😀 beta'), p('Finish here'));
  const after = relocateBookmark({ ...anchor, note: 'See rates', type: 'todo' }, shifted)!;
  expect(after).toMatchObject({ note: 'See rates', type: 'todo', index: 1, position: { start: 13, end: 24 } });
  expect(annotationRange(after, shifted)).toEqual({ from: from + 5, to: to + 5, node: false });
});

it('disambiguates identical quotes by context, tolerates a small edit inside the block and detaches lost ranges', () => {
  const doc = index(p('Same price'), p('Actual price'));
  const anchor = annotationAt(doc, 'rate', doc.blocks[1].pos + 8, doc.blocks[1].pos + 13)!;
  expect(relocateBookmark(anchor, index(p('New'), p('Same price'), p('Actual price')))?.index).toBe(2);
  const edited = index(p('New'), p('Actual prize'));
  expect(relocateBookmark(anchor, edited)?.quote?.exact).toBe('prize');
  expect(relocateBookmark(anchor, index(p('New'), p('Completely gone')))).toBeUndefined();
});

it('stores bounded endpoint quotes for long ranges and expands the selected span when text is inserted between them', () => {
  const middle = 'read the experimental section '.repeat(120);
  const head = 'Start reading this passage ';
  const tail = ' end of selected passage';
  const doc = index(p(head + middle + tail + ' after'));
  const anchor = annotationAt(doc, 'long', 1, 1 + head.length + middle.length + tail.length)!;
  expect(anchor.quote!.exact.length + anchor.endQuote!.exact.length).toBeLessThanOrEqual(80);
  const next = index(p('Before'), p(head + 'INSERTED' + middle + tail + ' after'));
  const moved = relocateBookmark(anchor, next)!;
  expect(moved.position!.end - moved.position!.start).toBe(anchor.position!.end - anchor.position!.start + 8);
});

it('can target inline images, Mermaid, code, callouts, tables and individual cells', () => {
  const row = (name: string, a: string, b: string) => schema.node('tableRow', null, [a, b].map(text => schema.node(name, null, p(text))));
  const table = schema.node('table', null, [row('tableHeader', 'Cost', 'Owner'), row('tableCell', '200', 'Sam')]);
  const image = schema.node('paragraph', null, [schema.text('See '), schema.node('image', { src: 'cost.png' })]);
  const diagram = schema.node('codeBlock', { language: 'mermaid' }, schema.text('graph TD\nA-->B'));
  const code = schema.node('codeBlock', { language: 'ts' }, schema.text('return 1'));
  const callout = schema.node('blockquote', null, p('[!TIP] Read this'));
  const doc = index(image, diagram, code, callout, table);
  const additions = [p('Moved'), image, diagram, code, callout, table];
  const shifted = index(...additions);
  const targets = [
    { from: 5, kind: 'image', selected: true },
    { from: doc.blocks[1].pos + 3, kind: 'diagram' },
    { from: doc.blocks[2].pos + 3, kind: 'code' },
    { from: doc.blocks[3].pos + 3, kind: 'callout' },
    { from: doc.blocks[4].pos, kind: 'table', selected: true },
    { from: doc.blocks[4].pos + table.child(0).nodeSize + 4, kind: 'cell' },
  ];
  for (const { from, kind, selected } of targets) {
    const anchor = annotationAt(doc, 'one', from, from, selected)!;
    expect(anchor.element?.kind).toBe(kind);
    expect(isBookmarkAnchor(anchor)).toBe(true);
    const original = annotationRange(anchor, doc)!;
    const moved = relocateBookmark(anchor, shifted)!;
    expect(annotationRange(moved, shifted)).toEqual({ node: true, from: original.from + 7, to: original.to + 7 });
    expect(relocateBookmark(anchor, index(p('Gone')))).toBeUndefined();
  }
});

it('anchors an individual list item and can import annotations by preview or at the top', () => {
  const list = (items: string[]) => schema.node('bulletList', null, items.map(s => schema.node('listItem', null, p(s))));
  const doc = index(p('Before'), list(['First', 'Second']), p('Last'));
  const item = annotationAt(doc, 'item', doc.blocks[1].pos + doc.blocks[1].node.child(0).nodeSize + 4)!;
  expect(item.quote?.exact).toBe('Second');
  const reordered = index(p('Before'), list(['Second', 'First']), p('Last'));
  expect(relocateBookmark(item, reordered)!.offset).toBeLessThan(item.offset);
  const draft = { ...annotationAt(doc, 'manual', 1)!, unanchored: true, preview: 'Last' };
  expect(relocateBookmark(draft, doc)).toMatchObject({ index: 2, preview: 'Last' });
  expect(relocateBookmark({ ...draft, preview: 'No match' }, doc)?.index).toBe(0);
  expect(sameAnchor(item, { ...item, name: 'Renamed' })).toBe(false);
});

it('records distinct whole-paragraph and inline targets and resolves each to the appropriate decoration', () => {
  const doc = index(p('Budget'), p('A note on cost.'));
  const block = doc.blocks[1];
  const whole = annotationAt(doc, 'whole', block.pos + 3)!;
  const text = annotationAt(doc, 'inline', block.pos + 1, block.pos + block.node.nodeSize - 1)!;
  expect(whole.quote).toEqual(text.quote);
  expect(whole.position).toEqual(text.position);
  expect(annotationRange(whole, doc)).toEqual({ from: block.pos, to: block.pos + block.node.nodeSize, node: true });
  expect(annotationRange(text, doc)?.node).toBe(false);
  const moved = relocateBookmark(whole, index(p('Inserted'), p('Budget'), p('A note on cost.')))!;
  expect(moved).toMatchObject({ index: 2, targetNode: 'paragraph' });
});

it('honours hand-written preview text in the middle of a long paragraph', () => {
  const doc = index(p('Top'), p('x'.repeat(200) + 'target words'));
  const anchor = { ...annotationAt(doc, 'manual', 1)!, unanchored: true, preview: 'target words' };
  const attached = relocateBookmark(anchor, doc)!;
  expect(attached).toMatchObject({ index: 1, targetNode: 'paragraph' });
  expect(attached.preview.length).toBeLessThanOrEqual(80);
});

it('retains the identity of a code block and paragraph edited in place, and detaches a deleted duplicate', () => {
  const code = schema.node('codeBlock', { language: 'mermaid' }, schema.text('graph TD\nA-->B'));
  const doc = index(code, p('first'), p('between'), p('first'));
  const state = EditorState.create({ doc: doc.doc });
  const diagram = annotationAt(doc, 'diagram', 2)!;
  const changed = state.tr.insertText('New', 9);
  const next = index(...changed.doc.content.content);
  const after = relocateBookmark(diagram, next, doc, [changed])!;
  expect(after.element?.kind).toBe('diagram');
  expect(after.element?.key).not.toEqual(diagram.element?.key);
  const paragraph = doc.blocks[1], anchor = annotationAt(doc, 'word', paragraph.pos + 1)!;
  const rewritten = state.tr.insertText('A different sentence', paragraph.pos + 1, paragraph.pos + paragraph.node.nodeSize - 1);
  expect(relocateBookmark(anchor, index(...rewritten.doc.content.content), doc, [rewritten])?.quote?.exact).toBe('A different sentence');
  const removed = state.tr.delete(paragraph.pos, paragraph.pos + paragraph.node.nodeSize);
  expect(relocateBookmark(anchor, index(...removed.doc.content.content), doc, [removed])).toBeUndefined();
});
