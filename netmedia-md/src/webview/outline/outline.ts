// Floating heading outline (view only, never writes): opens beside the text when there is room, or as a popover.
// The current section follows the scroll even while collapsed. Needs ≥3 headings.
// Also carries the in-doc anchor-link plugin, so one extension covers headings.
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { el, svg } from '../menus/popup';
import { anchorPlugin } from './anchors';
import { collectHeadings, goToHeading } from './headings';
import type { Heading } from './headings';

const MIN_HEADINGS = 3;
const GAP = 24; // px: the panel's right margin, and the minimum clear space between it and the text column
const MIN_WIDTH = 280;
const MAX_WIDTH = 360;
const DOCK_BUFFER = 16;
const TRIGGER_OFFSET = 96; // px from the viewport top that counts as "reading here"

function outlineView(view: EditorView) {
  const nav = el('nav', 'md-outline md-outline-hidden');
  nav.setAttribute('aria-label', 'Outline');
  nav.id = 'md-outline';
  const list = el('div', 'md-outline-list');
  const header = el('div', 'md-outline-head');
  const closeButton = el('button', 'md-outline-close');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Hide outline');
  closeButton.title = 'Hide outline';
  closeButton.append(svg('M6 6l12 12', 'M6 18 18 6'));
  header.append(el('span', '', 'On this page'), closeButton);
  nav.append(header, list);
  const toggle = el('button', 'md-outline-toggle');
  toggle.type = 'button';
  toggle.hidden = true;
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', nav.id);
  toggle.setAttribute('aria-label', 'Outline');
  toggle.title = 'Outline';
  toggle.append(svg('M4 6h16', 'M8 12h12', 'M8 18h12'), el('span', 'md-outline-label', 'Outline'));
  (document.querySelector('.md-top-row') ?? document.body).append(toggle);
  document.body.append(nav);

  let headings: Heading[] = [];
  let rows: HTMLElement[] = [];
  let open = false;
  let canDock = false;
  let docked = false;
  let current = -1;
  let scrollFrame = 0;
  let diagramEditing = false;
  let frame = 0;

  const currentRow = () => rows[current] ?? rows[0];
  const hidden = () => nav.classList.contains('md-outline-hidden');
  const revealRow = (row = currentRow()) => {
    if (!row || hidden()) return;
    const panel = nav.getBoundingClientRect();
    const top = header.getBoundingClientRect().bottom;
    const box = row.getBoundingClientRect();
    if (box.top < top) nav.scrollTop += box.top - top;
    else if (box.bottom > panel.bottom) nav.scrollTop += box.bottom - panel.bottom;
  };
  const layout = () => {
    const mode = document.body.dataset.outline ?? 'auto';
    const show = headings.length >= MIN_HEADINGS && mode !== 'off';
    const minimap = parseFloat(getComputedStyle(document.body).getPropertyValue('--md-minimap-room')) || 0;
    const space = document.documentElement.clientWidth - minimap - view.dom.getBoundingClientRect().right - 2 * GAP;
    // A small buffer when docking prevents rapid mode changes near the split-pane threshold.
    canDock = show && mode === 'auto' && space >= MIN_WIDTH - (canDock ? DOCK_BUFFER : 0);
    const wasDocked = docked;
    docked = canDock && !diagramEditing;
    if (docked !== wasDocked || !show) open = false;
    nav.classList.toggle('md-outline-hidden', !open);
    nav.classList.toggle('md-outline-pop', !docked);
    toggle.hidden = !show;
    toggle.setAttribute('aria-expanded', String(open));
    const width = canDock ? Math.min(MAX_WIDTH, Math.floor(space)) : 0;
    nav.style.width = docked ? `${width}px` : '';
    // Keep diagram geometry stable when the Outline is collapsed or a diagram enters its editing frame.
    if (width) {
      const scrollbar = window.innerWidth - document.documentElement.clientWidth;
      view.dom.style.setProperty('--outline-end-inset', `${width + 2 * GAP + scrollbar}px`);
    } else {
      view.dom.style.removeProperty('--outline-end-inset');
    }
  };
  const setOpen = (value: boolean) => {
    open = value;
    layout();
    if (value) revealRow();
  };

  const restoreFocus = (focused: Element | null, replacement?: HTMLElement) => {
    const outside = toggle.hidden ? view.dom : toggle;
    if ((replacement || nav.contains(focused)) && hidden()) outside.focus({ preventScroll: true });
    else if (replacement) replacement.focus({ preventScroll: true });
    else if (focused === toggle && toggle.hidden) (currentRow() ?? outside).focus({ preventScroll: true });
  };

  const highlight = () => {
    scrollFrame = 0;
    if (frame) return; // The pending draw will refresh heading positions first.
    const scroller = document.scrollingElement;
    const scrollable = scroller && scroller.scrollHeight - scroller.clientHeight > 2;
    const atEnd = scrollable && scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 2;
    let first = -1;
    let next = -1;
    for (const [index, heading] of headings.entries()) {
      const dom = view.nodeDOM(heading.pos);
      const box = dom instanceof HTMLElement && dom.getClientRects()[0];
      if (!box) continue;
      if (first === -1) first = index;
      if (atEnd || box.top <= TRIGGER_OFFSET) next = index;
      else break;
    }
    next = next === -1 ? first : next;
    if (next === current) return;
    const previous = rows[current];
    previous?.classList.remove('cur');
    previous?.removeAttribute('aria-current');
    current = next;
    rows[current]?.classList.add('cur');
    rows[current]?.setAttribute('aria-current', 'location');
    revealRow();
  };
  const scheduleHighlight = () => { scrollFrame ||= requestAnimationFrame(highlight); };
  const onScroll = () => {
    if (open && !nav.contains(document.activeElement)) setOpen(false);
    scheduleHighlight();
  };

  const draw = () => {
    frame = 0;
    const focused = document.activeElement;
    const index = rows.indexOf(focused as HTMLElement);
    const previous = headings[index]?.slug;
    const next = collectHeadings(view.state.doc);
    const sameRows = next.length === headings.length && next.every((h, index) => {
      const old = headings[index];
      return h.slug === old.slug && h.text === old.text && h.level === old.level;
    });
    headings = next;
    if (sameRows) { scheduleHighlight(); return; }
    rows = headings.map((h) => {
      const b = el('button', `md-outline-row l${Math.min(h.level, 4)}`, h.text);
      b.type = 'button';
      b.title = h.text;
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        // positions go stale between draws, so look the heading up again by slug
        const fresh = collectHeadings(view.state.doc).find((x) => x.slug === h.slug);
        if (fresh) goToHeading(view, fresh);
        else toggle.focus({ preventScroll: true });
        setOpen(false);
      });
      return b;
    });
    list.replaceChildren(...rows);
    current = -1;
    layout();
    scheduleHighlight();
    const replacement = index < 0 ? undefined
      : rows[headings.findIndex(h => h.slug === previous)] ?? rows[Math.min(index, rows.length - 1)] ?? view.dom;
    restoreFocus(focused, replacement);
  };
  const schedule = () => { frame ||= requestAnimationFrame(draw); };
  const close = () => {
    setOpen(false);
    toggle.focus({ preventScroll: true });
  };
  closeButton.addEventListener('click', close);
  toggle.addEventListener('click', event => {
    const opening = hidden();
    setOpen(opening);
    if (opening && event.detail === 0) currentRow()?.focus({ preventScroll: true });
  });
  const onResize = () => {
    const focused = document.activeElement;
    layout();
    scheduleHighlight();
    revealRow();
    restoreFocus(focused);
  };
  const onDown = (e: MouseEvent) => {
    const target = e.target as Node;
    if (open && !nav.contains(target) && !toggle.contains(target)) {
      if (nav.contains(document.activeElement)) toggle.focus({ preventScroll: true });
      setOpen(false);
    }
  };
  const onDiagramMode = () => {
    diagramEditing = view.dom.querySelector('.md-preview-visual-mode') !== null;
    toggle.classList.toggle('md-outline-toggle-compact', diagramEditing);
    open = false;
    onResize();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || e.isComposing || (e.target !== toggle && !nav.contains(e.target as Node))) return;
    if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
    const index = rows.indexOf(e.target as HTMLElement);
    if (index !== -1 && !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
      const dest = e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1
        : e.key === 'ArrowDown' ? Math.min(index + 1, rows.length - 1)
        : e.key === 'ArrowUp' ? Math.max(index - 1, 0) : -1;
      if (dest !== -1) {
        e.preventDefault();
        e.stopPropagation();
        rows[dest].focus({ preventScroll: true });
        revealRow(rows[dest]);
        return;
      }
    }
    if (hidden() || e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onResize);
  observer?.observe(view.dom);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);
  window.addEventListener('md-settings', onResize);
  view.dom.addEventListener('md-diagram-mode', onDiagramMode);
  document.addEventListener('mousedown', onDown);
  document.addEventListener('keydown', onKey);
  schedule();

  return {
    update: (v: EditorView, prev: { doc: unknown }) => { view = v; if (v.state.doc !== prev.doc) schedule(); },
    destroy: () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(scrollFrame);
      observer?.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('md-settings', onResize);
      view.dom.removeEventListener('md-diagram-mode', onDiagramMode);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      nav.remove();
      toggle.remove();
      view.dom.style.removeProperty('--outline-end-inset');
    },
  };
}

export const OutlineExtension = Extension.create({
  name: 'outline',
  addProseMirrorPlugins() {
    return [anchorPlugin(), new Plugin({ view: (v) => outlineView(v) })];
  },
});
