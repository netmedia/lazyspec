// Bookmark order wraps both ways and platform-specific shortcuts match physical keys.
import { expect, it } from 'vitest';
import type { BookmarkAnchor } from '../../protocol';
import { adjacentBookmark, bookmarkShortcut } from './navigation';

const anchors: BookmarkAnchor[] = [10, 4, 20].map(index => ({
  index, id: String(index), offset: 0, preview: '', fingerprint: { block: index, before: null, after: null },
}));

it('finds the nearest bookmark in the requested direction and wraps at both ends', () => {
  expect(adjacentBookmark(anchors, anchors[0], 1)?.index).toBe(20);
  expect(adjacentBookmark(anchors, anchors[0], -1)?.index).toBe(4);
  expect(adjacentBookmark(anchors, anchors[2], 1)?.index).toBe(4);
  expect(adjacentBookmark(anchors, anchors[1], -1)?.index).toBe(20);
  expect(adjacentBookmark([], anchors[0], 1)).toBeUndefined();
});

it('matches macOS option-modified physical keys and Windows Ctrl+Alt separately', () => {
  const mac = (code: string) => new KeyboardEvent('keydown', { code, key: '˚', metaKey: true, altKey: true });
  const windows = (code: string) => new KeyboardEvent('keydown', { code, ctrlKey: true, altKey: true });
  expect(bookmarkShortcut(mac('KeyK'), true)).toBe('toggle');
  expect(bookmarkShortcut(mac('KeyJ'), true)).toBe('previous');
  expect(bookmarkShortcut(mac('Semicolon'), true)).toBe('next');
  expect(bookmarkShortcut(mac('KeyL'), true)).toBeUndefined();
  expect(bookmarkShortcut(windows('KeyL'), false)).toBe('next');
  expect(bookmarkShortcut(windows('KeyL'), true)).toBeUndefined();
});
