// Relocate annotations after an edit made outside the editor (git pull, an agent): no edit mapping, only the saved selectors.
import { getSchema } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { expect, it } from 'vitest';
import { extensions } from '../markdown/schema';
import { annotationAt, indexBlocks, relocateBookmark } from './anchors';

const schema = getSchema(extensions());
const p = (text: string) => schema.node('paragraph', null, schema.text(text));
function index(...blocks: PMNode[]) {
  const gen = indexBlocks(schema.node('doc', null, blocks));
  let result = gen.next();
  while (!result.done) result = gen.next();
  return result.value;
}

const intro = p('Guests book a charter online.');
const target = 'The deposit is thirty percent of the total price and is due within seven days.';
const outro = p('Bank transfer remains available.');
const original = index(intro, p(target), outro);
const block = original.blocks[1];
const whole = annotationAt(original, 'whole', block.pos + 3)!;
const word = target.indexOf('seven days');
const inline = annotationAt(original, 'inline', block.pos + 1 + word, block.pos + 1 + word + 'seven days'.length)!;

const reworded = p('The deposit is thirty percent of the total price and is due within seven working days.');

it('follows a lightly reworded paragraph that kept its neighbours', () => {
  expect(relocateBookmark(whole, index(intro, reworded, outro))).toMatchObject({ index: 1 });
});

it('an inline note follows when words are inserted inside its quote', () => {
  expect(relocateBookmark(inline, index(intro, reworded, outro))?.index).toBe(1);
});

it('follows a fully rewritten paragraph when it is the only block left between its unchanged neighbours', () => {
  const next = index(intro, p('A third of the price is paid up front, at most a week after booking.'), outro);
  expect(relocateBookmark(whole, next)).toMatchObject({ index: 1 });
});

it('follows a lightly reworded paragraph that moved and got new neighbours', () => {
  const next = index(p('New opening.'), outro, p('Extra.'), reworded);
  expect(relocateBookmark(whole, next)?.index).toBe(3);
  expect(relocateBookmark(inline, next)?.index).toBe(3);
});

it('detaches rather than guessing when the paragraph is rewritten and its neighbours changed too', () => {
  const next = index(p('New opening.'), p('A third of the price is paid up front, at most a week after booking.'), p('New closing.'));
  expect(relocateBookmark(whole, next)).toBeUndefined();
  expect(relocateBookmark(inline, next)).toBeUndefined();
});

it('recovers the changed inline span when the paragraph moves beyond its old neighbours', () => {
  const filler = Array.from({ length: 60 }, (_, i) => p(`Unrelated entry ${i}.`));
  const next = index(intro, outro, ...filler, reworded);
  expect(relocateBookmark(whole, next)).toMatchObject({ index: 62, targetNode: 'paragraph' });
  expect(relocateBookmark(inline, next)).toMatchObject({ index: 62, quote: { exact: 'seven working days' } });
});

it('detaches when two reworded blocks score nearly equally even if the inline quote survives', () => {
  const first = p(target.replace('thirty', 'forty'));
  const second = p(target.replace('total price', 'entire cost'));
  const next = index(intro, outro, first, p('Extra.'), second);
  expect(relocateBookmark(whole, next)).toBeUndefined();
  expect(relocateBookmark(inline, next)).toBeUndefined();
});

it('leaves an inline note detached when only a different block has matching word endpoints', () => {
  const next = index(intro, p('A third of the price is paid up front.'), outro, p('Allow seven working days.'));
  expect(relocateBookmark(whole, next)).toMatchObject({ index: 1 });
  expect(relocateBookmark(inline, next)).toBeUndefined();
});

it('retries detached selectors without adopting a replacement by position, or choosing a tied candidate', () => {
  const saved = { ...whole, detached: true };
  expect(relocateBookmark(saved, index(intro, p('Completely unrelated replacement.'), outro))).toBeUndefined();
  expect(relocateBookmark(saved, index(intro, p(target), outro, intro, p(target), outro))).toBeUndefined();
  expect(relocateBookmark(saved, index(outro, reworded, intro))).toMatchObject({ index: 1, targetNode: 'paragraph' });
  const quoteOnly = { ...inline, detached: true, position: undefined, preview: '', fingerprint: { block: 0, before: null, after: null },
    quote: { type: 'TextQuoteSelector' as const, exact: 'seven days', prefix: '', suffix: '' } };
  expect(relocateBookmark(quoteOnly, index(p('seven days'), p('Also seven days')))).toBeUndefined();
  expect(relocateBookmark(quoteOnly, index(outro, p('Allow seven days')))).toMatchObject({ index: 1 });
});

it('recovers a unique detached quote even when the surrounding block matches two edited paragraphs', () => {
  const similar = p(target.replace('seven days', 'a week'));
  const next = index(similar, similar, p('Wait seven days before responding.'));
  expect(relocateBookmark({ ...inline, detached: true }, next)).toMatchObject({ index: 2, quote: { exact: 'seven days' } });
  expect(relocateBookmark(inline, next)).toBeUndefined();
});

it('keeps a tied quote detached even when a whole-paragraph fallback would accept its block', () => {
  const before = index(p('seven days'));
  const saved = annotationAt(before, 'whole', 2)!;
  expect(saved).toMatchObject({ targetNode: 'paragraph', quote: { exact: 'seven days', prefix: '', suffix: '' } });
  const next = index(p('seven days seven days'));
  expect(relocateBookmark({ ...saved, detached: true }, next)).toBeUndefined();
});

it('refreshes a rewritten list item note with its original metadata', () => {
  const list = (text: string) => schema.node('bulletList', null,
    ['Booking information', text].map(item => schema.node('listItem', null, p(item))));
  const old = index(intro, list(target), outro);
  const offset = 1 + old.blocks[1].node.child(0).nodeSize;
  const saved = annotationAt(old, 'item', old.blocks[1].pos + offset, undefined, true)!;
  const next = index(intro, list('Pay a third up front.'), outro);
  expect(relocateBookmark({ ...saved, note: 'Check the deposit terms' }, next)).toMatchObject({
    index: 1, targetNode: 'listItem', offset, quote: { exact: 'Pay a third up front.' }, note: 'Check the deposit terms',
  });
});

it('keeps a missing list item detached when an unrelated item takes its old position', () => {
  const list = (item: string) => schema.node('bulletList', null,
    ['A long unchanged list item providing most of the block fingerprint words', item].map(s => schema.node('listItem', null, p(s))));
  const before = index(list('New deposit'));
  const offset = 1 + before.blocks[0].node.child(0).nodeSize;
  const old = annotationAt(before, 'deposit', offset, offset, true)!;
  expect(relocateBookmark({ ...old, detached: true }, index(list('Other')))).toBeUndefined();
  expect(relocateBookmark({ ...old, detached: true }, before)).toEqual(old);
});

it('reattaches a moved element by its key and keeps identical candidates detached', () => {
  const image = (label: string) => schema.node('paragraph', null, [schema.text(label), schema.node('image', { src: 'cost.png' })]);
  const before = index(image('old'));
  const old = annotationAt(before, 'figure', 4, 4, true)!;
  const lost = { ...old, detached: true };
  expect(relocateBookmark(lost, index(p('unrelated')))).toBeUndefined();
  expect(relocateBookmark(lost, index(image('first'), image('second')))).toBeUndefined();
  expect(relocateBookmark(lost, index(p('unrelated'), image('new')))).toMatchObject({
    index: 1, element: { block: 1, kind: 'image', key: 'cost.png' },
  });
});
