// Exercise review ranges against real Markdown projection, in both staging and rejection directions.
import { describe, expect, it } from 'vitest';
import type { ReviewRange } from '../../protocol';
import { docFromJSON, parse, splitFrontmatter } from '../markdown/markdown';
import { computeChanges } from './diff';
import { reviewHunks } from './reviewHunks';

function projection(before: string, after: string) {
  const base = before.replace(/\r\n/g, '\n'), current = after.replace(/\r\n/g, '\n');
  const doc = docFromJSON(parse(splitFrontmatter(current).body));
  const changes = computeChanges(doc, before, after).changes;
  const hunks = reviewHunks(before, after, changes);
  function accept(ranges: ReviewRange[]) {
    return [...ranges].sort((a, b) => b.baseFrom - a.baseFrom || b.from - a.from)
      .reduce((text, r) => text.slice(0, r.baseFrom) + current.slice(r.from, r.to) + text.slice(r.baseTo), base);
  }
  function reject(ranges: ReviewRange[]) {
    return [...ranges].sort((a, b) => b.from - a.from || b.baseFrom - a.baseFrom)
      .reduce((text, r) => text.slice(0, r.from) + base.slice(r.baseFrom, r.baseTo) + text.slice(r.to), current);
  }
  const all = hunks.flatMap(h => h.ranges);
  expect(accept(all)).toBe(current);
  expect(reject(all)).toBe(base);
  return { hunks, accept, reject };
}

describe('review source hunks', () => {
  it('keeps adjacent list replacements separate, including UTF-16 offsets and CRLF', () => {
    const { hunks, accept, reject } = projection('- 😀 old\r\n- two\r\n', '- 😀 new\r\n- three\r\n');
    expect(hunks).toHaveLength(2);
    expect(accept(hunks[0].ranges)).toBe('- 😀 new\n- two\n');
    expect(reject(hunks[0].ranges)).toBe('- 😀 old\n- three\n');
  });

  it.each(['', '\n'])('attaches added paragraphs to their own separators at the beginning and end (%j)', end => {
    const { hunks, accept, reject } = projection('Keep' + end, 'First\n\nKeep\n\nLast' + end);
    expect(hunks).toHaveLength(2);
    expect(accept(hunks[0].ranges)).toBe('First\n\nKeep' + end);
    expect(accept(hunks[1].ranges)).toBe('Keep\n\nLast' + end);
    expect(reject(hunks[0].ranges)).toBe('Keep\n\nLast' + end);
  });

  it('rejects exactly one removed paragraph at either edge without leaving a blank line', () => {
    const { hunks, reject } = projection('First\n\nKeep\n\nLast', 'Keep');
    expect(hunks).toHaveLength(2);
    expect(reject(hunks[0].ranges)).toBe('First\n\nKeep');
    expect(reject(hunks[1].ranges)).toBe('Keep\n\nLast');
  });

  it('separates neighboring new paragraphs at BOF and EOF', () => {
    const { hunks, accept } = projection('Keep', 'A\n\nB\n\nKeep\n\nC\n\nD');
    expect(hunks.map(h => accept(h.ranges))).toEqual(['A\n\nKeep', 'B\n\nKeep', 'Keep\n\nC', 'Keep\n\nD']);
  });

  it('preserves save-base YAML and source spelling when reviewing one property', () => {
    const prefix = '---\n', suffix = '\n---\n\n*Keep*  ';
    const { hunks, reject } = projection(prefix + 'a: before\nb: old' + suffix, prefix + 'a: after\nb: new' + suffix);
    expect(hunks).toHaveLength(2);
    expect(reject(hunks[1].ranges)).toBe(prefix + 'a: after\nb: old' + suffix);
  });

  it.each(['', '```ts\n'])('splits disjoint edits inside a single multiline block (%j)', fence => {
    const end = fence ? '\n```' : '';
    const base = fence + 'first old\nstable line\nlast old' + end;
    const fresh = fence + 'first new\nstable line\nlast new' + end;
    const { hunks, accept, reject } = projection(base, fresh);
    expect(hunks).toHaveLength(2);
    expect(accept(hunks[0].ranges)).toBe(fence + 'first new\nstable line\nlast old' + end);
    expect(reject(hunks[0].ranges)).toBe(fence + 'first old\nstable line\nlast new' + end);
  });

  it('includes both source locations of a move and leaves an independent edit available', () => {
    const before = 'One\n\nTwo\n\nThree\n\nFour\n\nOld';
    const current = 'One\n\nThree\n\nFour\n\nTwo\n\nNew';
    const { hunks, accept, reject } = projection(before, current);
    expect(hunks).toHaveLength(2);
    const move = hunks.find(h => h.change.kind === 'moved')!;
    expect(accept(move.ranges)).toBe(current.replace('New', 'Old'));
    expect(reject(move.ranges)).toBe(before.replace('Old', 'New'));
  });

  it('keeps moved list numbering together and preserves a separate item edit', () => {
    const base = '1. First\n2. Second\n3. Third recap\n4. Fourth';
    const current = '1. First\n2. Third review\n3. Fourth\n4. Second';
    const { hunks, accept, reject } = projection(base, current);
    expect(hunks).toHaveLength(2);
    const move = hunks.find(h => h.change.kind === 'moved')!;
    expect(accept(move.ranges)).toBe(current.replace('review', 'recap'));
    expect(reject(move.ranges)).toBe(base.replace('recap', 'review'));
  });

  it('anchors source-only cards at the projected line, with visible whitespace in the preview', () => {
    const cards = reviewHunks('Text\n', 'Text', [], line => 10 + line);
    expect(cards[0].change).toMatchObject({ from: 11, to: 11, note: 'Markdown source · line 1', previousValue: '↵', currentValue: '∅' });
  });

  it('leaves equivalent Markdown spelling and the missing final newline independently reviewable', () => {
    const { hunks, accept } = projection('*word*\n\nother\n', '_word_\n\nother');
    expect(hunks).toHaveLength(2);
    expect(hunks.map(h => accept(h.ranges))).toEqual(['_word_\n\nother\n', '*word*\n\nother']);
  });

  it('offers one whole-file addition against an empty index entry', () => {
    const { hunks } = projection('', '# Title\n\nUnsaved body');
    expect(hunks).toHaveLength(1);
    expect(hunks[0].change.kind).toBe('added');
  });

  it('groups multiple changed cells on the same Markdown line under one source card', () => {
    const header = '| Name | Value |\n| --- | --- |\n';
    const { hunks } = projection(header + '| old | was |\n', header + '| new | now |\n');
    expect(hunks).toHaveLength(1);
    expect(hunks[0].change.note).toMatch(/source · line 3/);
  });
});
