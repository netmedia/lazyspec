// Bookmark order wraps both ways and platform-specific shortcuts prefer the typed letter.
import { afterEach, expect, it, vi } from 'vitest';
import type { BookmarkAnchor } from '../../protocol';
import { adjacentBookmark, bookmarkShortcut } from './navigation';

const anchors: BookmarkAnchor[] = [10, 4, 20].map(index => ({
  index, id: String(index), offset: 0, preview: '', fingerprint: { block: index, before: null, after: null },
}));

afterEach(() => vi.restoreAllMocks());

it('finds the nearest bookmark in the requested direction and wraps at both ends', () => {
  expect(adjacentBookmark(anchors, anchors[0], 1)?.index).toBe(20);
  expect(adjacentBookmark(anchors, anchors[0], -1)?.index).toBe(4);
  expect(adjacentBookmark(anchors, anchors[2], 1)?.index).toBe(4);
  expect(adjacentBookmark(anchors, anchors[1], -1)?.index).toBe(20);
  expect(adjacentBookmark([], anchors[0], 1)).toBeUndefined();
});

it.each(['MacIntel', 'Win32'])('matches annotation commands on %s', platform => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  const mac = platform === 'MacIntel';
  const key = (code: string, shiftKey = false) => new KeyboardEvent('keydown', {
    code, key: mac ? '˚' : '', shiftKey, altKey: true, metaKey: mac, ctrlKey: !mac,
  });
  expect(bookmarkShortcut(key('KeyK'))).toBe('toggle');
  expect(bookmarkShortcut(key('KeyK', true))).toBe('add');
  expect(bookmarkShortcut(key('KeyM'))).toBe('comment');
  expect(bookmarkShortcut(key('KeyJ'))).toBe('previous');
  expect(bookmarkShortcut(key('KeyL'))).toBe('next');
  expect(bookmarkShortcut(key('KeyL', true))).toBeUndefined();
  expect(bookmarkShortcut(key('Semicolon'))).toBeUndefined();
  const letter = (key: string, code: string, altGraph = false) => {
    const event = new KeyboardEvent('keydown', { key, code, altKey: true, metaKey: mac, ctrlKey: !mac });
    vi.spyOn(event, 'getModifierState').mockImplementation(name => name === 'AltGraph' && altGraph);
    return event;
  };
  expect(bookmarkShortcut(letter('l', 'Semicolon'))).toBe('next');
  expect(bookmarkShortcut(letter('m', 'KeyK'))).toBe('comment');
  expect(bookmarkShortcut(letter('x', 'KeyM'))).toBeUndefined();
  expect(bookmarkShortcut(letter('µ', 'KeyM', true))).toBeUndefined();
  expect(bookmarkShortcut(new KeyboardEvent('keydown', { code: 'KeyM', altKey: true, ctrlKey: mac, metaKey: !mac })))
    .toBeUndefined();
});

it('visits multiple annotations at the same position in both directions', () => {
  const ties = ['a', 'b', 'c'].map(id => ({ ...anchors[0], id }));
  expect(adjacentBookmark(ties, ties[0], 1)).toEqual(ties[1]);
  expect(adjacentBookmark(ties, ties[1], -1)).toEqual(ties[0]);
  expect(adjacentBookmark(ties, ties[2], 1)).toEqual(ties[0]);
});
