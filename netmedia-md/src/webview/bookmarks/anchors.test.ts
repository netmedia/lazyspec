// Top-level bookmark fingerprints, edit mapping, external relocation and heading paths.
import { Schema, type Node } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { expect, it } from 'vitest';
import { anchorAt, bookmarkItems, indexBlocks, relocateBookmark } from './anchors';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { content: 'text*', group: 'block' },
    heading: { content: 'text*', group: 'block', attrs: { level: {} } },
    text: {},
  },
});
const p = (text: string) => schema.node('paragraph', null, text ? schema.text(text) : undefined);
const h = (level: number, text: string) => schema.node('heading', { level }, schema.text(text));
const page = (...nodes: Node[]) => schema.node('doc', null, nodes);
function index(doc: Node) {
  const work = indexBlocks(doc);
  let result = work.next();
  while (!result.done) result = work.next();
  return result.value;
}

it('re-anchors after insertion above and maps the offset through an edit inside a long block', () => {
  const original = page(p('Before'), p('Long paragraph. '.repeat(30)), p('After'));
  const before = index(original);
  const saved = anchorAt(before, before.blocks[1], 'original', 200);
  const inserted = EditorState.create({ doc: original }).tr.insert(0, p('Inserted'));
  const moved = relocateBookmark(saved, index(inserted.doc), before, [inserted])!;
  expect(moved).toMatchObject({ index: 2, offset: 200 });
  const shifted = index(inserted.doc);
  const edited = EditorState.create({ doc: inserted.doc }).tr.insertText('New words. ', shifted.blocks[2].pos + 6);
  const updated = relocateBookmark(moved, index(edited.doc), shifted, [edited]);
  expect(updated).toMatchObject({ index: 2, offset: 211, preview: expect.stringContaining('New words.') });
  expect(updated?.fingerprint.block).not.toBe(saved.fingerprint.block);
});

it('drops a locally deleted block even when equal text survives elsewhere', () => {
  const original = page(p('First'), p('Repeated'), p('Middle'), p('Repeated'), p('Last'));
  const before = index(original);
  const target = before.blocks[1];
  const saved = anchorAt(before, target, 'first-copy', 1);
  const deleted = EditorState.create({ doc: original }).tr.delete(target.pos, target.pos + target.node.nodeSize);
  expect(relocateBookmark(saved, index(deleted.doc), before, [deleted])).toBeUndefined();
  expect(relocateBookmark(saved, index(page(p('First'), p('Middle'), p('Repeated'), p('Last'))), before)).toBeUndefined();
});

it('distinguishes identical blocks by their neighbours after an external update', () => {
  const before = index(page(p('A'), p('Repeated'), p('B'), p('C'), p('Repeated'), p('D')));
  const saved = anchorAt(before, before.blocks[4], 'target', 0);
  const after = index(page(p('A'), p('Repeated'), p('B'), p('New'), p('Distant'), p('C'), p('Repeated'), p('D')));
  expect(relocateBookmark(saved, after)).toMatchObject({ index: 6, fingerprint: saved.fingerprint });
});

it('retains a rewritten block between its neighbours and drops it when those neighbours become adjacent', () => {
  const before = index(page(p('Before'), p('Original paragraph'), p('After')));
  const saved = anchorAt(before, before.blocks[1], 'target', 0);
  const rewritten = index(page(p('Inserted'), p('Before'), p('Completely different'), p('After')));
  expect(relocateBookmark(saved, rewritten)).toMatchObject({ index: 2, preview: 'Completely different' });
  expect(relocateBookmark(saved, index(page(p('Inserted'), p('Before'), p('After'))))).toBeUndefined();
});

it('normalises casing and spacing and fingerprints the tail of a long block', () => {
  const a = index(page(p('One   two')));
  const b = index(page(p('  ONE two  ')));
  expect(a.blocks[0].hash).toBe(b.blocks[0].hash);
  const head = 'Repeat '.repeat(1000);
  const c = index(page(p(head + 'a')));
  const d = index(page(p(head + 'b')));
  expect(c.blocks[0].hash).not.toBe(d.blocks[0].hash);
});

it('lists bookmarks by position and includes the active heading ancestry', () => {
  const doc = index(page(p('Intro'), h(1, 'Parent'), h(3, 'Child'), p('First detail'), h(1, 'Other'), p('Later detail')));
  const marks = [5, 0, 3].map(i => anchorAt(doc, doc.blocks[i], `b${i}`, 0));
  expect(bookmarkItems(marks, doc).map(({ path, preview }) => [path, preview])).toEqual([
    ['', 'Intro'], ['Parent › Child', 'First detail'], ['Other', 'Later detail'],
  ]);
});
