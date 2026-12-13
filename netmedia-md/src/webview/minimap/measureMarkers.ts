// Read minimap marker geometry from editor decorations and the ProseMirror selection.
import type { EditorView } from '@tiptap/pm/view';
import type { Bounds } from './geometry';

export type MarkerKind = 'find' | 'current' | 'note' | 'broken' | 'bookmark';
export interface Marker extends Bounds { kind: MarkerKind }
export interface SelectionMarkers { caret?: Bounds; ranges: Bounds[] }
export interface MarkerGeometry {
  inColumn: (rect: DOMRect) => boolean;
  page: (rect: DOMRect) => Bounds;
}

export const MARKER_SELECTOR = '.md-find-hit, .md-ghost-range, .md-link-broken';

function collapsedSummary(el: Element): DOMRect | undefined {
  let collapsed = el.closest('.md-details[data-collapsed]');
  if (!collapsed) return;
  // Only the outermost summary is visible when several enclosing sections are collapsed.
  for (let outer = collapsed.parentElement?.closest('.md-details[data-collapsed]'); outer;
    outer = outer.parentElement?.closest('.md-details[data-collapsed]')) collapsed = outer;
  return collapsed.querySelector(':scope > .md-details-main > .md-details-summary')?.getBoundingClientRect();
}

export function measureMarkers(root: HTMLElement, geometry: MarkerGeometry, brokenImages: Bounds[]): Marker[] {
  const markers: Marker[] = brokenImages.map(box => ({ ...box, kind: 'broken' }));
  const notes = new Set<string>();
  const links = new Set<Element>();
  for (const el of root.querySelectorAll<HTMLElement>(MARKER_SELECTOR)) {
    if (el.closest('.md-change-deletion, .md-preview-surface')) continue;
    const note = el.dataset.mdGhostAnchor;
    const link = el.classList.contains('md-link-broken') ? (el.closest('a') ?? el) : undefined;
    const rects = Array.from(el.getClientRects()).filter(geometry.inColumn);
    if (!rects.length) {
      // A folded section or a rendered preview still has a visible position for its hidden source.
      const owner = collapsedSummary(el) ?? el.closest('.md-preview-block')?.getBoundingClientRect();
      if (owner && geometry.inColumn(owner)) {
        rects.push(new DOMRect(owner.left, owner.top, Math.min(owner.width, 22), Math.min(owner.height, 18)));
      }
    }
    if (!rects.length) continue;
    if (el.classList.contains('md-find-hit')) {
      const kind = el.classList.contains('md-find-current') ? 'current' : 'find';
      for (const rect of rects) markers.push({ ...geometry.page(rect), kind });
    }
    if (note && !notes.has(note)) {
      notes.add(note);
      markers.push({ ...geometry.page(rects[0]), kind: 'note' });
    }
    if (link && !links.has(link)) {
      links.add(link);
      markers.push({ ...geometry.page(rects[0]), kind: 'broken' });
    }
  }
  return markers.sort((a, b) => a.top - b.top);
}

/** Read on a selection change or layout measurement, even when focus is in the find input. */
export function measureSelection(view: EditorView, left: number, scrollY: number): SelectionMarkers {
  const selection = view.state.selection;
  const { head, anchor } = selection;
  const at = view.coordsAtPos(head, head > anchor ? -1 : 1);
  const caret = at.bottom > at.top
    ? { top: at.top + scrollY, left: at.left - left, height: at.bottom - at.top, width: 0 }
    : undefined;
  const ranges: Bounds[] = [];
  if (selection.empty) return { caret, ranges };
  const range = view.dom.ownerDocument.createRange();
  for (const { $from, $to } of selection.ranges) {
    const start = view.domAtPos($from.pos, 1);
    const end = view.domAtPos($to.pos, -1);
    range.setStart(start.node, start.offset);
    range.setEnd(end.node, end.offset);
    for (const r of range.getClientRects()) {
      if (r.width > 0 && r.height > 0) ranges.push({ top: r.top + scrollY, left: r.left - left, width: r.width, height: r.height });
    }
  }
  return { caret, ranges };
}
