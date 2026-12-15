// Scroll overview tick geometry, document order, and navigation.
import { describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { extensions } from '../markdown/schema';
import { parse } from '../markdown/markdown';
import { publishStripMapping } from '../minimap/stripMapping';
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

  it('mounts one tick coloured by what changed, split for word replacements', () => {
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
      expect(markers.map(marker => Number(marker.dataset.changeId))).toEqual(changes.map(change => change.id));
      // Working edits are coloured by what happened; a word replacement is split red and green.
      expect(markers.map(marker => marker.dataset.tone)).toEqual(['removed-added', 'removed', 'added', 'moved']);
      expect(markers.filter(marker => marker.getAttribute('aria-current') === 'true')).toEqual([markers[0]]);
      expect(markers[0].getAttribute('aria-label')).toMatch(/\+\d+ \/ −\d+ characters/);
      markers[0].click();
      expect(select.mock.calls).toEqual([[current]]);
    } finally {
      ruler.root.remove();
      editor.destroy();
    }
  });

  it('labels the committed marker and gives it the branch tone', () => {
    const editor = new Editor({ element: document.createElement('div'), extensions: extensions(), content: parse('Branch text.') });
    const { changes } = computeChanges(editor.state.doc, '', 'Branch text.');
    changes[0].origin = 'branch';
    const ruler = mountRuler(editor, changes, undefined, undefined, () => {});
    try {
      const marker = ruler.root.querySelector<HTMLButtonElement>('.md-change-marker');
      expect(marker?.dataset.tone).toBe('branch');
      expect(marker?.getAttribute('aria-label')).toContain('Committed on the branch');
    } finally {
      ruler.root.remove();
      editor.destroy();
    }
  });

  it('aligns overlapping changes with the painted block, refreshes on remeasure, and scrolls the track without measuring', async () => {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({ element, extensions: [...extensions(), TrackChanges], content: parse('New text.') });
    const change: Change = { id: 1, kind: 'changed', from: 0, to: editor.state.doc.content.size,
      lines: { from: 1, to: 1 }, inserted: [{ from: 1, to: 4 }], removed: [{ at: 1, text: 'Old' }] };
    showChanges(editor, [change], change.id, () => {});
    const select = vi.fn();
    const ruler = mountRuler(editor, [change, { ...change, id: 2 }], change.id, undefined, select);
    const view = editor.view.dom;
    const block = view.querySelector<HTMLElement>('.md-change-block')!;
    const rect = vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 100, 400, 10));
    vi.spyOn(view.querySelector<HTMLElement>('.md-change-removed')!, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(10, 120, 10, 20));
    const coords = vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 10, right: 20, top: 120, bottom: 140 });
    const scrollHeight = vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(2000);
    vi.spyOn(ruler.root, 'clientHeight', 'get').mockReturnValue(500);
    const markers = Array.from(ruler.root.querySelectorAll<HTMLButtonElement>('.md-change-marker'));
    const tops = () => markers.map(marker => marker.style.top);
    try {
      const projection = { scaleY: 0.1, pageHeight: 2000, dpr: 2 };
      publishStripMapping(view, { projection, contentTop: 0 });
      expect(tops()).toEqual(['9.5px', '9.5px']);
      expect(markers.map(marker => marker.style.height)).toEqual(['2px', '2px']);
      expect(markers.map(marker => marker.style.insetInlineStart)).toEqual(['0%', '50%']);
      expect(coords).not.toHaveBeenCalled();
      for (const marker of markers) marker.click();
      expect(select.mock.calls).toEqual([[1], [2]]);

      rect.mockReturnValue(new DOMRect(10, 140, 400, 20));
      const remeasured = { ...projection };
      publishStripMapping(view, { projection: remeasured, contentTop: 0 });
      expect(tops()).toEqual(['14px', '14px']);

      rect.mockClear();
      publishStripMapping(view, { projection: remeasured, contentTop: 4 });
      ruler.layoutThumb();
      expect(tops()).toEqual(['14px', '14px']);
      expect(markers[0].parentElement?.style.translate).toBe('0 -4px');
      expect(rect).not.toHaveBeenCalled();
      expect(scrollHeight).not.toHaveBeenCalled();

      publishStripMapping(view, undefined);
      expect(tops()).toEqual(['30px', '39px']);
      expect(markers[0].style.height).toBe('8px');
      expect(markers[0].parentElement?.style.translate).toBe('');

      ruler.root.remove();
      await Promise.resolve();
      publishStripMapping(view, { projection, contentTop: 0 });
      expect(rect).not.toHaveBeenCalled();
    } finally {
      publishStripMapping(view, undefined);
      scrollHeight.mockRestore();
      ruler.root.remove();
      editor.destroy();
      element.remove();
    }
  });
});
