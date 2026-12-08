// Scroll-height overview markers, viewport thumb, and current change geometry.
import type { Editor } from '@tiptap/core';
import { el } from '../menus/popup';
import { authorFor, authorLabel, description, kindLabel, type ChangeAuthors } from './card';
import type { Change } from './types';

type Range = { from: number; to: number };

/** Endpoints are on the changed lines, not on the enclosing block's boundaries. */
export function rangeExtent(ranges: Range[], coords: (pos: number, side?: number) => Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>): DOMRect {
  const rects = ranges.flatMap(({ from, to }) => [coords(from, 1), ...(to > from ? [coords(to, -1)] : [])]);
  return unionRects(rects);
}

function unionRects(rects: Pick<DOMRect, 'top' | 'bottom' | 'left' | 'right'>[]): DOMRect {
  let top = Infinity, bottom = -Infinity, left = Infinity, right = -Infinity;
  for (const rect of rects) {
    top = Math.min(top, rect.top); bottom = Math.max(bottom, rect.bottom);
    left = Math.min(left, rect.left); right = Math.max(right, rect.right);
  }
  return rects.length ? new DOMRect(left, top, right - left, bottom - top) : new DOMRect();
}

type Tone = 'added' | 'removed' | 'moved';

export function markerColour(change: Change, textLength: (range: Range) => number): { tones: Tone[]; detail: string } {
  if (change.kind === 'moved') return { tones: ['moved'], detail: 'Moved' };
  const inserted = change.currentValue?.length ?? change.inserted.reduce((sum, range) => sum + textLength(range), 0);
  let removed = change.previousValue?.length ?? change.removed.reduce((sum, word) => sum + word.text.length, 0);
  if (change.kind === 'removed' && !removed) removed = change.removedMarkdown?.length ?? 0;
  const hasInsertion = change.inserted.length > 0 || change.currentValue !== undefined || change.kind === 'added';
  const hasRemoval = change.removed.length > 0 || change.previousValue !== undefined || change.kind === 'removed';
  // One tick per side, in order of the first changed range on each side.
  // History widgets precede current text when they share a document position.
  const firstInsertion = change.inserted.reduce((pos, range) => Math.min(pos, range.from), change.inserted[0]?.from ?? change.from);
  const firstRemoval = change.removed.reduce((pos, word) => Math.min(pos, word.at), change.removed[0]?.at ?? change.from);
  const tones: Tone[] = hasInsertion && hasRemoval
    ? firstRemoval <= firstInsertion
      ? ['removed', 'added'] : ['added', 'removed']
    : hasRemoval ? ['removed'] : ['added'];
  return { tones, detail: `+${inserted} / −${removed} characters` };
}

export function changeRect(editor: Editor, change: Change): DOMRect {
  if (change.detail === 'property') {
    const props = document.querySelector('.md-change-property[data-change-id="' + change.id + '"]') ?? document.querySelector('.md-props');
    if (props) return props.getBoundingClientRect();
  }
  const widget = change.kind === 'removed' && change.from === change.to && editor.view.dom.querySelector(`[data-change-id="${change.id}"]`);
  if (widget) return widget.getBoundingClientRect();
  const ranges = [...change.inserted, ...change.removed.map(word => ({ from: word.at, to: word.at }))];
  if (ranges.length) {
    const extent = rangeExtent(ranges, (pos, side) => editor.view.coordsAtPos(pos, side));
    // Deleted lines can occupy more than one visual line at a single anchor.
    const removed = editor.view.dom.querySelectorAll<HTMLElement>(`.md-change-removed[data-change-id="${change.id}"]`);
    return unionRects([extent, ...Array.from(removed, mark => mark.getBoundingClientRect())]);
  }
  const node = editor.state.doc.nodeAt(change.from);
  if (node && !node.isText && change.from + node.nodeSize === change.to) {
    const dom = editor.view.nodeDOM(change.from);
    if (dom instanceof HTMLElement) return dom.getBoundingClientRect();
  }
  const at = editor.view.coordsAtPos(change.from);
  const end = change.to > change.from ? editor.view.coordsAtPos(change.to, -1) : at;
  return new DOMRect(Math.min(at.left, end.left), at.top,
    Math.max(at.right, end.right) - Math.min(at.left, end.left), Math.max(at.bottom, end.bottom) - at.top);
}

type Geometry = { top: number; height: number };

/** Project the first changed line onto the scroll-height overview. */
/** A marker spans the changed block's share of the page (at least 4px, 8px when current), so a long deleted block shows as long. */
export function markerGeometry(top: number, scrollHeight: number, rulerHeight: number, current: boolean, blockHeight = 0): Geometry {
  const height = Math.max(current ? 8 : 4, Math.round(blockHeight * rulerHeight / scrollHeight));
  return { top: Math.max(0, Math.min(rulerHeight, top * rulerHeight / scrollHeight)), height };
}

/** Keep the 1px gap and order; backfill from the bottom when the ticks fit. */
export function separateMarkers(geometries: Geometry[], rulerHeight: number): Geometry[] {
  const items = geometries.map((geometry, index) => ({ ...geometry, index })).sort((a, b) => a.top - b.top);
  let end = 0;
  for (const item of items) {
    item.top = Math.max(item.top, end);
    end = item.top + item.height + 1;
  }
  if (end > rulerHeight + 1) {
    end = rulerHeight;
    for (const item of [...items].reverse()) {
      item.top = Math.min(item.top, end - item.height);
      end = item.top - 1;
    }
    // A very dense document may exceed the available pixels. Never shrink
    // or overlap ticks: keep the full ordered stack starting at the top.
    const shift = Math.max(0, -(items[0]?.top ?? 0));
    for (const item of items) item.top += shift;
  }
  return items.sort((a, b) => a.index - b.index).map(({ top, height }) => ({ top, height }));
}

export function mountRuler(editor: Editor, changes: Change[], current: number | undefined, authors: ChangeAuthors | undefined, select: (id: number) => void) {
  const root = el('div', 'md-change-ruler');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Document changes');
  const thumb = el('div', 'md-change-thumb');
  root.append(thumb);
  const position = current === undefined ? -1 : changes.findIndex(change => change.id === current);
  if (changes.length) {
    const badge = el('div', 'md-change-count', position >= 0 ? `${position + 1} / ${changes.length}` : String(changes.length));
    badge.setAttribute('aria-hidden', 'true');
    root.append(badge);
  }
  const markers = changes.flatMap(change => {
    const colour = markerColour(change, range => editor.state.doc.textBetween(range.from, range.to, '', ' ').length);
    const label = kindLabel(change) + ' · ' + description(change);
    return colour.tones.map(tone => {
      const marker = el('button', 'md-change-marker');
      marker.type = 'button';
      marker.dataset.kind = change.kind;
      marker.dataset.tone = tone;
      marker.dataset.changeId = String(change.id);
      if (change.id === current) marker.setAttribute('aria-current', 'true');
      marker.setAttribute('aria-label', label + ' · ' + colour.detail + ' · ' + authorLabel(authorFor(change, authors)));
      const tooltip = el('span', 'md-change-tooltip');
      tooltip.append(el('span', '', label), el('span', '', colour.detail), el('span', '', authorLabel(authorFor(change, authors))));
      marker.append(tooltip);
      // Pointer navigation keeps the editor's caret; keyboard navigation may
      // keep focus on the marker for repeated navigation.
      marker.addEventListener('mousedown', event => {
        if (event.button === 0 && editor.isEditable) event.preventDefault();
      });
      marker.addEventListener('click', event => {
        if (event.detail > 0 && editor.isEditable) editor.view.focus();
        select(change.id);
      });
      marker.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); });
      root.append(marker);
      return { change, marker };
    });
  });
  document.body.append(root);
  const layoutThumb = () => {
    const height = Math.max(document.documentElement.scrollHeight, window.innerHeight);
    thumb.style.top = `${100 * window.scrollY / height}%`;
    thumb.style.height = `${100 * window.innerHeight / height}%`;
  };
  const positionMarkers = () => {
    const height = Math.max(document.documentElement.scrollHeight, window.innerHeight);
    const rulerHeight = root.clientHeight;
    const rects = new Map(changes.map(change => [change.id, changeRect(editor, change)]));
    const geometries = separateMarkers(markers.map(({ change }) =>
      markerGeometry((rects.get(change.id)?.top ?? 0) + window.scrollY, height, rulerHeight, change.id === current, rects.get(change.id)?.height ?? 0)), rulerHeight);
    for (const [i, { marker }] of markers.entries()) {
      const geometry = geometries[i];
      marker.style.top = `${geometry.top}px`;
      marker.style.height = `${geometry.height}px`;
    }
  };
  return { root, layoutThumb, positionMarkers };
}
