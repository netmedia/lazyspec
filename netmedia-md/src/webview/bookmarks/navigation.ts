// Pick a bookmark in document order and match physical shortcut keys in the custom editor.
import type { BookmarkAnchor, BookmarkCommand } from '../../protocol';

type Location = Pick<BookmarkAnchor, 'index' | 'offset'>;
const compare = (a: Location, b: Location) => a.index - b.index || a.offset - b.offset;

export function adjacentBookmark(anchors: Iterable<BookmarkAnchor>, from: Location, dir: 1 | -1): BookmarkAnchor | undefined {
  let nearest: BookmarkAnchor | undefined;
  let wrap: BookmarkAnchor | undefined;
  for (const anchor of anchors) {
    if (!wrap || dir * compare(anchor, wrap) < 0) wrap = anchor;
    if (dir * compare(anchor, from) > 0 && (!nearest || dir * compare(anchor, nearest) < 0)) nearest = anchor;
  }
  return nearest ?? wrap;
}

export function bookmarkShortcut(event: KeyboardEvent, mac: boolean): BookmarkCommand | undefined {
  if (event.defaultPrevented || event.isComposing || event.shiftKey || !event.altKey || event.getModifierState('AltGraph') ||
      event.metaKey !== mac || event.ctrlKey === mac) return;
  if (event.code === 'KeyK') return 'toggle';
  if (event.code === 'KeyJ') return 'previous';
  if (event.code === (mac ? 'Semicolon' : 'KeyL')) return 'next';
}
