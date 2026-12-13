// Byte-exact Markdown merge cases, conflict coordinates, and the large-document host budget.
import { describe, expect, it } from 'vitest';
import { keepBoth, merge3, MergeConflicts } from './merge3';

describe('merge3', () => {
  it.each([
    ['separate blocks', '# A\n\nbody\n', '# B\n\nbody\n', '# A\n\nmore\n', '# B\n\nmore\n'],
    ['adjacent lines', 'a\nb\n', 'A\nb\n', 'a\nB\n', 'A\nB\n'],
    ['identical edit', 'a', 'b', 'b', 'b'],
    ['CRLF', 'a\r\n\r\nb\r\n', 'x\r\n\r\nb\r\n', 'a\r\n\r\ny\r\n', 'x\r\n\r\ny\r\n'],
  ])('%s', (_, b, m, e, text) => expect(merge3(b, m, e)).toEqual({ text, conflicts: [] }));

  it.each([
    '---\r\none: a\r\ntwo: b\r\n---\r\nbody\r\n',
    '| first | next |\n| --- | --- |\n| one: a | 1 |\n| two: b | 2 |\n',
    '~~~~ts\none: a\n\n\ntwo: b\n~~~~\n',
  ])('merges lines inside a compound block', base => {
    const mine = base.replace('one: a', 'one: changed');
    expect(merge3(base, mine, base.replace('two: b', 'two: 外'))).toEqual({ text: mine.replace('two: b', 'two: 外'), conflicts: [] });
  });

  it.each([
    ['same line', 'a\r\nb\r\n', 'a\r\nl\r\n', 'a\r\nr\r\n', 'l\r\n', 'r\r\n'],
    ['concurrent inserts', 'a\nb\n', 'a\nleft\nb\n', 'a\nright\nb\n', 'left\n', 'right\n'],
    ['delete vs edit', 'a\nb\n', 'a\n', 'a\nB\n', '', 'B\n'],
    ['external deletion', 'a\nb\n', 'a\nB\n', 'a\n', 'B\n', ''],
  ])('%s preserves both alternatives', (_, b, m, e, mine, external) => {
    const merged = merge3(b, m, e);
    expect(merged.text).toBe(e);
    expect(merged.conflicts).toHaveLength(1);
    const [h] = merged.conflicts;
    expect([h.mine, h.external, merged.text.slice(h.from, h.to)]).toEqual([mine, external, external]);
  });

  it('keeps disjoint edits around multiple independent conflicts', () => {
    const result = merge3('a\nb\nc\nd\ne', 'A\nB\nc\nD\ne', 'a\nX\nc\nY\nE');
    expect(result.conflicts.length).toBe(2);
    expect(result.text).toBe('A\nX\nc\nY\nE');
    for (const h of result.conflicts) expect(result.text.slice(h.from, h.to)).toBe(h.external);
  });

  it('joins EOF variants once in document EOL', () => {
    expect(keepBoth('left', 'right', '\r\n')).toBe('left\r\nright');
    expect(keepBoth('left\n', 'right', '\n')).toBe('left\nright');
  });

  it('merges 200 KB within 30 ms', () => {
    const base = Array.from({ length: 4600 }, (_, i) => 'Paragraph ' + i + ' with several words in this block.\n\n').join('');
    const mine = base.replace('Paragraph 15 ', 'My paragraph '), external = base.replace('Paragraph 4000 ', 'External paragraph ');
    const start = performance.now();
    const result = merge3(base, mine, external);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(30);
    expect(result).toEqual({ text: mine.replace('Paragraph 4000 ', 'External paragraph '), conflicts: [] });
  });
});

it('preserves pending alternatives through a second disk change and an edit spanning two cards', () => {
  const state = new MergeConflicts();
  const first = merge3('a\nb\nc\nd\ne', 'a\nB\nc\nD\ne', 'a\nX\nc\nY\ne');
  state.replace(first.conflicts, first.text);
  const next = state.snapshot(first.text).merge(first.text, 'A\nX\nc\nY\ne');
  expect(next.text).toBe('A\nX\nc\nY\ne');
  expect(next.conflicts.map(h => h.mine)).toEqual(['B\n', 'D\n']);
  state.move([{ rangeOffset: 0, rangeLength: first.text.length, text: 'rewritten' }], 'rewritten');
  expect(state.items).toHaveLength(1);
  expect(state.items[0].mine).toBe('a\nB\nc\nD\ne');
  expect(state.items[0].external).toBe('rewritten');
});
