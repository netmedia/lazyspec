// Builds the blame overlay outside ProseMirror and positions it without covering the hovered line.
import { el } from '../menus/popup';
import { post } from '../bridge';
import type { BlockAuthors } from './blameBlocks';
import { closeButton } from './card';
import { relativeDate } from './blameCard';

type Bounds = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>;
type Size = { width: number; height: number };
const GAP = 8;
const MAX_WIDTH = 360;

export function blameTooltipPosition(first: Bounds, hovered: Bounds, column: Bounds, bounds: Bounds, size: Size) {
  const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
  if (size.width > bounds.right - bounds.left || size.height > bounds.bottom - bounds.top) return;
  const marginTop = clamp(first.top, bounds.top, bounds.bottom - size.height);
  if (column.right + GAP + size.width <= bounds.right)
    return { left: Math.max(bounds.left, column.right + GAP), top: marginTop };
  if (column.left - GAP - size.width >= bounds.left)
    return { left: Math.min(bounds.right - size.width, column.left - GAP - size.width), top: marginTop };
  const left = clamp(first.left, bounds.left, bounds.right - size.width);
  const above = first.top - GAP - size.height;
  if (above >= bounds.top && above + size.height <= bounds.bottom) return { left, top: above };
  // At the top edge there may be no room above the block; never clamp across its hovered line.
  const below = hovered.bottom + GAP;
  if (below >= bounds.top && below + size.height <= bounds.bottom) return { left, top: below };
}

export function mountBlameTooltip({ latest }: BlockAuthors, details: () => void, close: () => void): HTMLElement {
  const tooltip = el('div', 'md-blame-annotation');
  tooltip.setAttribute('role', 'tooltip');
  const identity = el('div', 'md-blame-line');
  const date = el('span', 'md-blame-date', latest.commit ? relativeDate(latest.date) : 'not committed yet');
  if (latest.commit) date.title = new Date(latest.date).toLocaleString();
  identity.append(el('strong', 'md-blame-text', latest.commit ? latest.author : 'You'), ' · ', date);
  tooltip.append(identity);
  const button = (label: string, action: () => void) => {
    const control = el('button', 'md-blame-link', label);
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  };
  const commit = latest.commit;
  const actions = el('div', 'md-blame-line');
  if (commit) {
    const subject = el('div', 'md-blame-subject', latest.summary);
    subject.title = latest.summary;
    tooltip.append(subject);
    const sha = button(commit.slice(0, 7), () => post({ type: 'changesOpenCommit', commit }));
    sha.setAttribute('aria-label', 'Open commit ' + commit.slice(0, 7));
    actions.append(sha);
  }
  const detail = button('Details', details);
  detail.title = 'History (Alt+Enter)';
  actions.append(detail);
  tooltip.append(actions, closeButton(close));
  // Clicking a control must not replace the editor's text selection.
  tooltip.addEventListener('mousedown', event => event.preventDefault());
  tooltip.addEventListener('keydown', event => {
    if (['Enter', ' ', 'Tab'].includes(event.key)) event.stopPropagation();
  });
  document.body.append(tooltip);
  return tooltip;
}

export function positionBlameTooltip(tooltip: HTMLElement, editor: HTMLElement, first: Bounds, hovered: Bounds): boolean {
  const column = editor.getBoundingClientRect();
  const ruler = document.querySelector('.md-change-ruler')?.getBoundingClientRect();
  const bounds = {
    left: 8,
    right: Math.min(document.documentElement.clientWidth - 8, ruler ? ruler.left - GAP : Infinity),
    top: 8,
    bottom: window.innerHeight - 8,
  };
  if (hovered.bottom < bounds.top || hovered.top > bounds.bottom || bounds.right <= bounds.left) {
    tooltip.style.visibility = 'hidden';
    return false;
  }
  tooltip.style.maxWidth = `${Math.min(MAX_WIDTH, bounds.right - bounds.left)}px`;
  const rightRoom = bounds.right - column.right - GAP;
  const leftRoom = column.left - bounds.left - GAP;
  // Prefer a wrapped tooltip in a usable margin rather than obscuring text.
  if (tooltip.offsetWidth > rightRoom && tooltip.offsetWidth > leftRoom) {
    const room = Math.max(rightRoom, leftRoom);
    if (room >= 200) tooltip.style.maxWidth = `${Math.min(MAX_WIDTH, Math.floor(room))}px`;
  }
  const position = blameTooltipPosition(first, hovered, column, bounds, { width: tooltip.offsetWidth, height: tooltip.offsetHeight });
  tooltip.style.visibility = position ? 'visible' : 'hidden';
  if (!position) return false;
  tooltip.style.left = `${position.left}px`;
  tooltip.style.top = `${position.top}px`;
  return true;
}
