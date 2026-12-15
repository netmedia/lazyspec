// Top-level external-change alignment, including deleted anchors and moved blocks.
import { describe, expect, it } from 'vitest';
import { docFromJSON, parse } from '../markdown/markdown';
import { diffBlocks } from './diff';

const doc = (...blocks: string[]) => docFromJSON(parse(blocks.join('\n\n')));

describe('disk block diff', () => {
  it('marks an insertion and follows the old blocks through the shift', () => {
    const diff = diffBlocks(doc('A', 'B'), doc('A', 'New', 'B'));
    expect(diff.spots).toEqual([{ kind: 'block', index: 1 }]);
    expect(diff.remap({ kind: 'block', index: 1 })).toEqual({ kind: 'block', index: 2 });
  });

  it('marks changes to rich content even when the visible text stayed the same', () => {
    expect(diffBlocks(doc('A', '[Link](a.md)', 'B'), doc('A', '[Link](b.md)', 'B')).spots)
      .toEqual([{ kind: 'block', index: 1 }]);
  });

  it('anchors deletions before the surviving block or after the final block', () => {
    const diff = diffBlocks(doc('A', 'Gone', 'B', 'Tail'), doc('A', 'B'));
    expect(diff.spots).toEqual([{ kind: 'deleted', index: 1 }, { kind: 'deleted', index: 2 }]);
    expect(diff.remap({ kind: 'block', index: 1 })).toEqual({ kind: 'deleted', index: 1 });
    expect(diffBlocks(doc('A'), doc()).spots).toEqual([{ kind: 'deleted', index: 0 }]);
  });

  it('marks the destination of a moved block without flashing displaced neighbors', () => {
    const diff = diffBlocks(doc('A', 'Move', 'B', 'C'), doc('A', 'B', 'C', 'Move'));
    expect(diff.spots).toEqual([{ kind: 'block', index: 3 }]);
    expect(diff.remap({ kind: 'block', index: 1 })).toEqual({ kind: 'block', index: 3 });
  });

  it('handles repeated blocks after a large insertion with distant changes', () => {
    const middle = Array.from({ length: 1500 }, (_, i) => `Block ${i} with a repeated sentence about recent changes to the deployment plan and the records kept by the operations team.`);
    const inserted = Array.from({ length: 70 }, (_, i) => `New ${i}`);
    const diff = diffBlocks(doc('Old lead', ...middle, 'Repeat', 'Repeat', 'Old tail'),
      doc('New lead', ...inserted, ...middle, 'Repeat', 'Repeat', 'New tail'));
    expect(diff.spots.map(spot => spot.index)).toEqual([...Array.from({ length: 71 }, (_, i) => i), 1573]);
  });
});
