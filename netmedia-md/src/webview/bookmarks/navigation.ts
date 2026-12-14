// Navigate annotations in document order and match physical shortcut keys in the custom editor.
import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import type { BookmarkAnchor, BookmarkCommand } from '../../protocol';

export interface AnnotationTarget { from: number; to: number; node: boolean }

export function annotationTarget(editor: Editor, readLiveRange = false): AnnotationTarget {
  const { view } = editor;
  const { dom, state: { selection } } = view;
  if (selection instanceof CellSelection) {
    const cell = selection.$headCell;
    const from = selection.isRowSelection() && selection.isColSelection() ? cell.before(cell.depth - 1) : cell.pos;
    return { from, to: from, node: true };
  }
  if (readLiveRange || selection.empty || !editor.isEditable) {
    // Reading mode and a just-finished mouse drag can have a native range ahead of the PM selection.
    const native = dom.ownerDocument.getSelection();
    if (native?.rangeCount && !native.isCollapsed) {
      const range = native.getRangeAt(0);
      const inside = (node: Node) => dom.contains(node) && !(node instanceof Element ? node : node.parentElement)?.closest('.ProseMirror-widget');
      if (inside(range.startContainer) && inside(range.endContainer)) {
        const from = view.posAtDOM(range.startContainer, range.startOffset, 1);
        const to = view.posAtDOM(range.endContainer, range.endOffset, -1);
        if (from >= 0 && to > from) return { from, to, node: false };
      }
    }
  }
  return { from: selection.from, to: selection.to, node: selection instanceof NodeSelection };
}

type Location = Pick<BookmarkAnchor, 'index' | 'offset'> & { id?: string };
const compare = (a: Location, b: Location) => a.index - b.index || a.offset - b.offset ||
  (a.id && b.id ? a.id.localeCompare(b.id) : 0);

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
  if (event.defaultPrevented || event.isComposing || !event.altKey || event.getModifierState('AltGraph') ||
      event.metaKey !== mac || event.ctrlKey === mac) return;
  if (event.code === 'KeyK') return event.shiftKey ? 'add' : 'toggle';
  if (event.shiftKey) return;
  if (event.code === 'KeyJ') return 'previous';
  if (event.code === 'KeyL' || (mac && event.code === 'Semicolon')) return 'next';
}
