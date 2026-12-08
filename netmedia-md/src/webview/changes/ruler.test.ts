// Scroll overview tick geometry, document order, and navigation.
import { describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { extensions } from '../markdown/schema';
import { parse } from '../markdown/markdown';
import { computeChanges } from './diff';
import { markerColour, markerGeometry, mountRuler, rangeExtent, separateMarkers } from './ruler';
import { showChanges, TrackChanges } from './plugin';
import type { Change } from './types';

vi.mock('../bridge', () => ({ post: vi.fn() }));

describe('change ruler', () => {
  it('projects the first changed line with fixed 4px and current 8px ticks', () => {
    expect(markerGeometry(400, 2000, 500, false)).toEqual({ top: 100, height: 4 });
    expect(markerGeometry(400, 2000, 500, true)).toEqual({ top: 100, height: 8 });
    expect(markerGeometry(0, 2000, 500, false)).toEqual({ top: 0, height: 4 });
    expect(markerGeometry(400, 2000, 500, false, 1000).height).toBe(250);
    expect(markerGeometry(400, 2000, 500, true, 20).height).toBe(8);
    expect(separateMarkers([markerGeometry(1999, 2000, 500, false)], 500)).toEqual([{ top: 496, height: 4 }]);
  });

  it('colours actual edits in the order of the first changed range on each side', () => {
    const change: Change = { id: 1, kind: 'changed', from: 0, to: 100, lines: { from: 1, to: 1 },
      inserted: [{ from: 2, to: 84 }], removed: [], removedMarkdown: 'Entire old paragraph' };
    const length = ({ from, to }: { from: number; to: number }) => to - from;
    expect(markerColour(change, length)).toEqual({ tones: ['added'], detail: '+82 / −0 characters' });
    expect(markerColour({ ...change, removed: [{ at: 1, text: 'ab' }] }, length))
      .toEqual({ tones: ['removed', 'added'], detail: '+82 / −2 characters' });
    expect(markerColour({ ...change, removed: [{ at: 3, text: 'ab' }] }, length))
      .toEqual({ tones: ['added', 'removed'], detail: '+82 / −2 characters' });
    expect(markerColour({ ...change, removed: [{ at: 2, text: 'ab' }] }, length).tones).toEqual(['removed', 'added']);
    expect(markerColour({ ...change, inserted: [], removed: [{ at: 3, text: 'ab' }] }, length).tones).toEqual(['removed']);
    expect(markerColour({ ...change, kind: 'moved' }, length).tones).toEqual(['moved']);
  });

  it('uses only the changed range endpoints and deletion anchor, not the block', () => {
    const coords = vi.fn((pos: number, side?: number) => new DOMRect(10, pos * 10 + (side === -1 ? -10 : 0), 0, 10));
    const rect = rangeExtent([{ from: 3, to: 5 }, { from: 7, to: 7 }], coords);
    expect(coords.mock.calls).toEqual([[3, 1], [5, -1], [7, 1]]);
    expect({ top: rect.top, height: rect.height }).toEqual({ top: 30, height: 50 });
  });

  it('nudges later ticks down by the preceding height plus one pixel', () => {
    expect(separateMarkers([{ top: 20, height: 4 }, { top: 20, height: 4 }, { top: 22, height: 8 }], 100)).toEqual([
      { top: 20, height: 4 }, { top: 25, height: 4 }, { top: 30, height: 8 },
    ]);
  });

  it('backfills a collision at the bottom without swapping current and normal ticks', () => {
    expect(separateMarkers([{ top: 97, height: 4 }, { top: 98, height: 8 }], 100)).toEqual([
      { top: 87, height: 4 }, { top: 92, height: 8 },
    ]);
  });

  it('mounts one tick per side of a change, even with separate word ranges', () => {
    const before = 'Old text and unchanged middle with old ending.\n\nStable.\n\nRemove me.\n\nAnchor.\n\nMove one.\n\nKeep two.\n\nKeep three.';
    const after = 'New text and unchanged middle with new ending.\n\nStable.\n\nAnchor.\n\nAdded.\n\nKeep two.\n\nKeep three.\n\nMove one.';
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(after) });
    const { changes, counts } = computeChanges(editor.state.doc, before, after);
    const current = changes[0].id;
    showChanges(editor, changes, current, () => {});
    const select = vi.fn();
    const ruler = mountRuler(editor, changes, current, undefined, select);
    try {
      expect(counts).toEqual({ added: 1, removed: 1, changed: 1, moved: 1 });
      expect(changes[0].inserted).toHaveLength(2);
      const markers = Array.from(ruler.root.querySelectorAll<HTMLButtonElement>('.md-change-marker'));
      expect(markers.map(marker => Number(marker.dataset.changeId))).toEqual([current, current, ...changes.slice(1).map(change => change.id)]);
      expect(markers.slice(0, 2).map(marker => marker.dataset.tone)).toEqual(['removed', 'added']);
      expect(markers.filter(marker => marker.getAttribute('aria-current') === 'true')).toEqual(markers.slice(0, 2));
      for (const marker of markers.slice(0, 2)) {
        expect(marker.getAttribute('aria-label')).toMatch(/\+\d+ \/ −\d+ characters/);
        marker.click();
      }
      expect(select.mock.calls).toEqual([[current], [current]]);
    } finally {
      ruler.root.remove();
      editor.destroy();
    }
  });
});
