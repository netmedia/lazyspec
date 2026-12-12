import { describe, expect, it } from 'vitest';
import { align } from './align';

describe('rendered comparison alignment', () => {
  it('keeps unchanged blocks aligned around inserts, removals and replacements', () => {
    expect(align(['heading', 'removed', 'same', 'old', 'end'], ['heading', 'same', 'new', 'end', 'inserted'])).toEqual([
      { original: 0, modified: 0, kind: 'equal' },
      { original: 1, kind: 'deleted' },
      { original: 2, modified: 1, kind: 'equal' },
      { original: 3, modified: 2, kind: 'changed' },
      { original: 4, modified: 3, kind: 'equal' },
      { modified: 4, kind: 'added' },
    ]);
  });

  it('keeps every block exactly once, in order, with repeated sections and moves', () => {
    const original = ['heading', 'repeat', 'move', 'repeat', 'end'];
    const modified = ['heading', 'move', 'repeat', 'repeat', 'end'];
    const rows = align(original, modified);
    expect(rows.flatMap(({ original }) => original === undefined ? [] : [original])).toEqual([0, 1, 2, 3, 4]);
    expect(rows.flatMap(({ modified }) => modified === undefined ? [] : [modified])).toEqual([0, 1, 2, 3, 4]);
    expect(rows.filter(({ kind }) => kind !== 'equal').map(({ kind }) => kind)).toEqual(['deleted', 'added']);
  });

  it('handles entire-file additions, deletions, and identical empty revisions', () => {
    expect(align([], [])).toEqual([]);
    expect(align([], ['new'])).toEqual([{ modified: 0, kind: 'added' }]);
    expect(align(['old'], [])).toEqual([{ original: 0, kind: 'deleted' }]);
  });

  it('bounds work for a long altered document and still matches nearby anchors', () => {
    const original = Array.from({ length: 2000 }, (_, i) => 'before ' + i);
    const modified = original.map((s, i) => i % 2 ? s : 'after ' + i);
    expect(align(original, modified).filter(({ kind }) => kind === 'changed')).toHaveLength(1000);
  });
});
