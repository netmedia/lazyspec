// Hover lens sizing, strip projection and section/change context in document coordinates.
import { ANNOTATION_TYPES, type AnnotationType } from '../../protocol';
import { isAnnotationMarker } from '../bookmarks/annotationMarker';
import { firstFrom, type MiniScale } from './geometry';
import type { ChangeBand } from './measureChanges';
import type { Marker } from './measureMarkers';

const PANEL_WIDTH = 292;
const CANVAS_HEIGHT = 168;
// Border + padding on both axes, plus the 13px header and 8px row gap.
const PANEL_CHROME = { width: 22, height: 45 };
const WINDOW_MARGIN = 8;
const LENS_INSET = 3;
const MAX_COLUMN_ZOOM = 4;
const MAX_LINE_ZOOM = 2;

export interface SectionHeading {
  top: number;
  level: number;
  text: string;
}

export interface HeadingPath { top: number; parts: string[] }

export function stripColumn(natural: MiniScale, columnWidth: number, stripWidth: number): MiniScale {
  const left = 10, right = 13;
  return { ...natural, inset: left, x: Math.max(1, stripWidth - left - right) / Math.max(1, columnWidth) };
}

export function lensViewport(windowWidth: number, windowHeight: number): { width: number; height: number } {
  return {
    width: Math.max(1, Math.min(PANEL_WIDTH, windowWidth - WINDOW_MARGIN * 2) - PANEL_CHROME.width),
    height: Math.max(1, Math.min(CANVAS_HEIGHT, windowHeight - WINDOW_MARGIN * 2 - PANEL_CHROME.height)),
  };
}

export function fitLens(natural: MiniScale, columnWidth: number, width: number): MiniScale {
  const x = Math.min(Math.max(1, width - 2 * LENS_INSET) / Math.max(1, columnWidth), natural.x * MAX_COLUMN_ZOOM);
  // Keep the full-width crop readable without magnifying the document's line gaps.
  const factor = Math.max(1, Math.min(MAX_LINE_ZOOM, x / natural.x));
  return { x, y: natural.y * factor, inset: LENS_INSET };
}

export function lensRegion(
  hover: number, contentTop: number, stripY: number, zoomY: number, scrollHeight: number, height: number,
): { top: number; bandTop: number; bandHeight: number } {
  const pageY = (hover + contentTop) / stripY;
  const top = Math.max(0, Math.min(scrollHeight * zoomY - height, pageY * zoomY - height / 2));
  return {
    top,
    bandTop: (top / zoomY) * stripY - contentTop,
    bandHeight: Math.max(2, (Math.min(height, scrollHeight * zoomY) / zoomY) * stripY),
  };
}

export function lensPosition(
  bandTop: number, stripLeft: number, width: number, height: number, windowWidth: number, windowHeight: number,
): { top: number; right: number } {
  return {
    top: Math.max(WINDOW_MARGIN, Math.min(bandTop, windowHeight - height - PANEL_CHROME.height - WINDOW_MARGIN)),
    right: Math.max(WINDOW_MARGIN, Math.min(windowWidth - stripLeft + WINDOW_MARGIN,
      windowWidth - width - PANEL_CHROME.width - WINDOW_MARGIN)),
  };
}

/** Cache each heading's ancestors in document order, including skipped heading levels. */
export function headingPaths(headings: SectionHeading[]): HeadingPath[] {
  const ancestors: SectionHeading[] = [];
  return headings.map(heading => {
    while (ancestors.length && ancestors[ancestors.length - 1].level >= heading.level) ancestors.pop();
    ancestors.push(heading);
    return { top: heading.top, parts: ancestors.map(h => h.text) };
  });
}

export function headingPathAt(paths: HeadingPath[], centre: number): string[] | undefined {
  let next = firstFrom(paths, centre);
  while (paths[next]?.top === centre) next++;
  return paths[next - 1]?.parts;
}

export function lensPositionLabel(centre: number, scrollHeight: number, count: number, viewport?: { top: number; height: number }): string {
  const percent = Math.round(100 * centre / Math.max(1, scrollHeight));
  const status = `${percent}%${count ? ` · ${count} ${count === 1 ? 'change' : 'changes'}` : ''}`;
  if (!viewport) return status;
  const bottom = viewport.top + viewport.height;
  if (centre >= viewport.top && centre <= bottom) return `here · ${status}`;
  const above = centre < viewport.top;
  const screens = Math.ceil((above ? viewport.top - centre : centre - bottom) / Math.max(1, viewport.height));
  return `${above ? '↑' : '↓'} ${screens} ${screens === 1 ? 'screen' : 'screens'} · ${status}`;
}

/** Summarize only the visible crop. The lens caches this string between scroll frames. */
export function lensAnnotationLabel(markers: Marker[], maxHeight: number, from: number, to: number): string {
  const counts = new Map<AnnotationType, number>();
  const names: string[] = [];
  let named = 0;
  for (let i = firstFrom(markers, from - maxHeight); i < markers.length && markers[i].top < to; i++) {
    const marker = markers[i];
    if (marker.kind !== 'bookmark' || marker.top + marker.height <= from) continue;
    const annotated = isAnnotationMarker(marker) ? marker : undefined;
    const type = annotated?.annotationType ?? 'bookmark';
    counts.set(type, (counts.get(type) ?? 0) + 1);
    if (annotated?.label) {
      named++;
      if (names.length < 2) names.push(annotated.label);
    }
  }
  const summary = ANNOTATION_TYPES.flatMap(type => {
    const count = counts.get(type);
    return count ? [`${count} ${type}${count === 1 ? '' : 's'}`] : [];
  }).join(' · ');
  return named ? `${summary}: ${names.join(', ')}${named > names.length ? '…' : ''}` : summary;
}

/** Count a modified block once, and deduplicate wrapped standalone inline edits. */
export function lensChangeCount(changes: ChangeBand[], maxHeight: number, from: number, to: number): number {
  let count = 0;
  const inline = new Set<number>();
  for (let i = firstFrom(changes, from - maxHeight); i < changes.length && changes[i].top < to; i++) {
    const change = changes[i];
    if (change.withinChangedBlock || change.continued || change.top + change.height <= from) continue;
    if (change.inline === undefined) count++;
    else inline.add(change.inline);
  }
  return count + inline.size;
}
