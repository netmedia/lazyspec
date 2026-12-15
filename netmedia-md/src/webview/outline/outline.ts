// View-only heading outline and in-document anchors. Opens docked when there is room, or as a popover.
import { Extension } from '@tiptap/core';
import { Plugin, type EditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { scheduleWork } from '../deferredWork';
import { plainTextblockEdit } from './headingEdits';
import { displayedChangeRanges } from '../changes/plugin';
import { el, svg } from '../menus/popup';
import { syncDiagramRoom } from '../settings';
import { anchorPlugin } from './anchors';
import { collectHeadings, goToHeading, headingAtOffset, headingBranches, headingSteps, measureHeadingOffsets, renderHeadingRows, updateSectionDots } from './headings';
import type { Heading, HeadingBranch, HeadingOffset, OutlineRow } from './headings';

const MIN_HEADINGS = 3;
const GAP = 24; // px: the panel's right margin, and the minimum clear space between it and the text column
const MIN_WIDTH = 280;
const MAX_WIDTH = 320;
const DOCK_BUFFER = 16;
const TRIGGER_OFFSET = 96; // px from the viewport top that counts as "reading here"
const fold = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

function outlineView(view: EditorView) {
  const nav = el('nav', 'md-outline md-outline-hidden');
  nav.setAttribute('aria-label', 'Outline');
  nav.id = 'md-outline';
  const list = el('div', 'md-outline-list');
  const header = el('div', 'md-outline-head');
  const progress = el('span', 'md-outline-progress');
  const closeButton = el('button', 'md-outline-close');
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Hide outline');
  closeButton.title = 'Hide outline';
  closeButton.append(svg('M6 6l12 12', 'M6 18 18 6'));
  header.append(el('strong', '', 'On this page'), progress, closeButton);
  const filterBox = el('label', 'md-outline-filter');
  const filter = el('input', '');
  filter.placeholder = 'Filter headings';
  filter.setAttribute('aria-label', filter.placeholder);
  filterBox.append(svg('M15.5 10a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0z', 'M14 14l5 5'), filter);
  const empty = el('div', 'md-outline-empty', 'No matching headings');
  empty.hidden = true;
  const footer = el('div', 'md-outline-foot');
  const changeCount = el('span', '');
  footer.append(el('span', '', '↑↓ move · Enter jump · Esc close'), changeCount);
  nav.append(header, filterBox, list, footer);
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
  let rows: OutlineRow[] = [];
  let branches: HeadingBranch[] = [];
  let searchText: string[] = [];
  let query = '';
  let activePath = new Set<number>();
  const overrides = new Map<string, boolean>();
  let changes: ReturnType<typeof displayedChangeRanges>;
  let drawnDoc: EditorView['state']['doc'] | undefined;
  let open = false;
  let canDock = false;
  let docked = false;
  let current = -1;
  let offsets: HeadingOffset[] = [];
  let cancelMeasure: (() => void) | undefined;
  let maxScroll = 0;
  let percent = -1;
  let scrollFrame = 0;
  let diagramEditing = false;
  let cancelDraw: (() => void) | undefined;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  const pendingHeadings = () => list.hasAttribute('aria-busy');
  const body = document.body;
  const scrollState = 'data-md-page-scrolling';
  let previewQuiet = false;

  const visibleRows = () => rows.filter(({ item }) => !item.closest('[hidden]'));
  const currentRow = () => {
    const row = rows[current];
    return (row && !row.item.closest('[hidden]') ? row : visibleRows()[0])?.jump;
  };
  const hidden = () => nav.classList.contains('md-outline-hidden');
  const quiet = () => open || body.hasAttribute(scrollState);
  const syncPreviewActions = (suppress = quiet(), refresh = false) => {
    if (previewQuiet === suppress && !refresh) return;
    previewQuiet = suppress;
    for (const actions of view.dom.querySelectorAll('.md-mermaid-block > .md-preview-actions')) {
      actions.toggleAttribute('data-md-preview-quiet', suppress);
    }
  };
  // The scroll signal has no CSS dependents on body. Apply it only to these action bars.
  const scrollStateObserver = new MutationObserver(() => syncPreviewActions());
  scrollStateObserver.observe(body, { attributes: true, attributeFilter: [scrollState] });
  // IntersectionObserver reveals the active row after layout on a page scroll.
  const rowObserver = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
    rowObserver?.disconnect();
    if (!entry?.rootBounds || hidden() || entry.target !== rows[current]?.jump) return;
    const { top, bottom } = entry.boundingClientRect;
    if (top < entry.rootBounds.top) list.scrollBy(0, top - entry.rootBounds.top);
    else if (bottom > entry.rootBounds.bottom) list.scrollBy(0, bottom - entry.rootBounds.bottom);
  }, { root: list, threshold: 1 });
  const revealRow = (row = currentRow()) => {
    if (!row || hidden()) return;
    const panel = list.getBoundingClientRect();
    const box = row.getBoundingClientRect();
    if (box.top < panel.top) list.scrollTop += box.top - panel.top;
    else if (box.bottom > panel.bottom) list.scrollTop += box.bottom - panel.bottom;
  };
  const updateProgress = (scrollY: number) => {
    const next = maxScroll > 2 ? Math.round(100 * Math.max(0, Math.min(1, scrollY / maxScroll))) : 0;
    if (next === percent) return;
    percent = next;
    progress.textContent = `${percent}% · ${headings.length} sections`;
  };
  const showPanel = () => {
    nav.classList.toggle('md-outline-hidden', !open);
    toggle.setAttribute('aria-expanded', String(open));
    syncPreviewActions();
    if (!open) rowObserver?.disconnect();
  };
  let space = 0, scrollbar = 0;
  const readSpace = () => {
    const room = parseFloat(getComputedStyle(nav).getPropertyValue('--md-minimap-room')) || 0;
    const width = document.documentElement.clientWidth;
    space = width - room - view.dom.getBoundingClientRect().right - 2 * GAP;
    scrollbar = window.innerWidth - width;
  };
  const layout = () => {
    const mode = document.body.dataset.outline ?? 'auto';
    const show = (headings.length >= MIN_HEADINGS || pendingHeadings()) && mode !== 'off';
    // A small buffer when docking prevents rapid mode changes near the split-pane threshold.
    canDock = show && mode === 'auto' && space >= MIN_WIDTH - (canDock ? DOCK_BUFFER : 0);
    const wasDocked = docked;
    docked = canDock && !diagramEditing;
    if ((!pendingHeadings() && docked !== wasDocked) || !show) open = false;
    nav.classList.toggle('md-outline-pop', !docked);
    toggle.hidden = !show;
    showPanel();
    const width = canDock ? Math.min(MAX_WIDTH, Math.floor(space)) : 0;
    nav.style.width = docked ? `${width}px` : '';
    // The inherited inset affects every descendant. Reserve it once rows are known or the user opens the panel.
    if (width && pendingHeadings() && !open) return;
    view.dom.style.setProperty('--outline-end-inset', width ? `${width + 2 * GAP + scrollbar}px` : '');
  };
  const setOpen = (value: boolean) => {
    open = value && !toggle.hidden;
    if (open && pendingHeadings()) layout();
    else showPanel();
    if (open) {
      if (!pendingHeadings()) updateProgress(window.scrollY);
      revealRow();
    }
  };
  const restoreFocus = (focused: Element | null, replacement?: HTMLElement) => {
    const outside = toggle.hidden ? view.dom : toggle;
    if ((replacement || nav.contains(focused)) && hidden()) outside.focus({ preventScroll: true });
    else if (replacement) replacement.focus({ preventScroll: true });
    else if (focused === toggle && toggle.hidden) outside.focus({ preventScroll: true });
  };
  const updateBranch = (index: number, heading = headings[index]) => {
    const branch = rows[index]?.branch;
    if (!branch) return;
    const expanded = !!query || (overrides.get(heading.slug) ?? activePath.has(index));
    branch.group.hidden = !expanded;
    branch.chevron.setAttribute('aria-expanded', String(expanded));
    branch.chevron.setAttribute('aria-label', `${expanded ? 'Collapse' : 'Expand'} ${heading.text}`);
    branch.chevron.disabled = !!query;
    branch.count.hidden = expanded;
  };
  const filterRows = () => {
    query = fold(filter.value.trim());
    const matches = new Set<number>();
    for (let i = rows.length - 1; i >= 0; i--) {
      const visible = !query || matches.has(i) || searchText[i].includes(query);
      rows[i].item.hidden = !visible;
      if (query && visible) matches.add(branches[i].parent);
      updateBranch(i);
    }
    empty.hidden = rows.length === 0 || !rows.every(({ item }) => item.hidden);
  };
  const highlight = () => {
    scrollFrame = 0;
    if (cancelDraw || debounce !== undefined) return;
    const scrollY = window.scrollY;
    if (open || percent < 0) updateProgress(scrollY);
    const atEnd = maxScroll > 2 && maxScroll - scrollY <= 2;
    const next = (atEnd ? offsets.at(-1)?.index : headingAtOffset(offsets, scrollY + TRIGGER_OFFSET)) ?? -1;
    if (next === current) return;
    rows[current]?.jump.classList.remove('cur');
    rows[current]?.jump.removeAttribute('aria-current');
    const previous = activePath;
    activePath = new Set();
    for (let i = next; i >= 0; i = branches[i].parent) activePath.add(i);
    const focused = document.activeElement;
    for (const index of new Set([...previous, ...activePath])) {
      rows[index].item.classList.toggle('md-outline-ancestor', index !== next && activePath.has(index));
      updateBranch(index);
    }
    current = next;
    const row = rows[current];
    row?.jump.classList.add('cur');
    row?.jump.setAttribute('aria-current', 'location');
    // A branch can close under keyboard focus as the page moves.
    if (open && focused instanceof HTMLElement && list.contains(focused) && focused.closest('[hidden]')) {
      (row && !row.item.closest('[hidden]') ? row.jump : filter).focus({ preventScroll: true });
    }
    rowObserver?.disconnect();
    if (open && row && !row.item.closest('[hidden]')) rowObserver?.observe(row.jump);
  };
  const scheduleHighlight = () => { scrollFrame ||= requestAnimationFrame(highlight); };
  const invalidateOffsets = () => {
    cancelMeasure?.();
    if (drawnDoc !== view.state.doc) return;
    cancelMeasure = scheduleWork((function* () {
      offsets = yield* measureHeadingOffsets(view, headings);
      const scroller = document.scrollingElement;
      maxScroll = scroller ? scroller.scrollHeight - scroller.clientHeight : 0;
      cancelMeasure = undefined;
      scheduleHighlight();
    })(), 'outline');
  };
  const onScroll = () => {
    if (open && !nav.contains(document.activeElement)) setOpen(false);
    scheduleHighlight();
  };
  let hadDots = false;
  let cancelDots: (() => void) | undefined;
  const updateDots = () => {
    changes = displayedChangeRanges(view.state);
    cancelDots?.();
    const ranges = changes ?? [];
    if (hadDots || ranges.length) {
      hadDots = true; // A cancelled clear can leave some dots on screen.
      cancelDots = scheduleWork((function* () {
        yield* updateSectionDots(rows, headings, branches, ranges);
        hadDots = ranges.length > 0;
      })(), 'outline');
    }
    changeCount.textContent = changes?.length ? `${changes.length} ${changes.length === 1 ? 'change' : 'changes'}` : '';
  };
  const finishPending = () => {
    if (!pendingHeadings()) return;
    const focused = document.activeElement;
    list.removeAttribute('aria-busy');
    layout();
    restoreFocus(focused);
  };
  function* draw() {
    const doc = view.state.doc;
    if (drawnDoc === doc) {
      cancelDraw = undefined;
      finishPending();
      updateDots();
      return;
    }
    const edit = drawnDoc && plainTextblockEdit(drawnDoc, doc);
    if (edit) {
      // Positions belong to this projection. The shared document index is immutable.
      if (edit.delta) {
        const moved: Heading[] = [];
        for (const h of headings) {
          moved.push(h.pos >= edit.from ? { ...h, pos: h.pos + edit.delta } : h);
          yield;
        }
        headings = moved;
      }
    } else {
      const next = yield* headingSteps(doc);
      let same = next.length === headings.length;
      for (let i = 0; same && i < next.length; i++) {
        const a = next[i], b = headings[i];
        same = a.level === b.level;
        yield;
      }
      if (!same) {
        const nextBranches = yield* headingBranches(next);
        const fragment = document.createDocumentFragment();
        const nextRows = yield* renderHeadingRows(fragment, nav.id, next, nextBranches, slug => {
          const fresh = collectHeadings(view.state.doc).find(x => x.slug === slug);
          if (fresh) goToHeading(view, fresh);
          else toggle.focus({ preventScroll: true });
          setOpen(false);
        }, (index, expanded) => {
          overrides.set(headings[index].slug, expanded);
          updateBranch(index);
        });
        const labels: string[] = [];
        for (const [i, h] of next.entries()) {
          labels.push(fold(h.text));
          const branch = nextRows[i].branch;
          if (branch) {
            const expanded = overrides.get(h.slug) ?? false;
            branch.group.hidden = !expanded;
            branch.chevron.setAttribute('aria-expanded', String(expanded));
            branch.chevron.setAttribute('aria-label', `${expanded ? 'Collapse' : 'Expand'} ${h.text}`);
            branch.count.hidden = expanded;
          }
          yield;
        }
        list.removeAttribute('aria-busy');
        const focused = document.activeElement;
        const index = rows.findIndex(({ item }) => item.contains(focused));
        const previous = headings[index]?.slug;
        headings = next;
        branches = nextBranches;
        searchText = labels;
        rows = nextRows;
        list.replaceChildren(fragment, empty);
        empty.hidden = true;
        current = percent = -1;
        activePath.clear();
        offsets = [];
        if (filter.value.trim() || query) filterRows();
        layout();
        const row = rows[headings.findIndex(h => h.slug === previous)] ?? rows[Math.min(index, rows.length - 1)];
        const replacement = index < 0 ? undefined : row && !row.item.closest('[hidden]') ? row.jump : filter;
        restoreFocus(focused, replacement);
      } else {
        for (const [i, h] of next.entries()) {
          const row = rows[i];
          if (row.slug !== h.slug || row.jump.title !== h.text) {
            row.slug = h.slug;
            row.jump.title = h.text;
            row.jump.querySelector('.md-outline-title')!.textContent = h.text;
            searchText[i] = fold(h.text);
            updateBranch(i, h);
          }
          yield;
        }
        headings = next;
        if (query) filterRows();
      }
    }
    drawnDoc = doc;
    cancelDraw = undefined;
    finishPending();
    updateDots();
    if (doc !== view.state.doc) schedule(true); // Catch up positions after prose edits during the first build.
    else invalidateOffsets();
  }
  const schedule = (edited = false, headingsMayChange = true) => {
    cancelDraw?.();
    if (drawnDoc !== view.state.doc) cancelMeasure?.();
    clearTimeout(debounce);
    if (!rows.length && drawnDoc !== view.state.doc && headingsMayChange && !pendingHeadings()) {
      list.setAttribute('aria-busy', 'true');
      layout();
    }
    const start = () => {
      debounce = undefined;
      cancelDraw = scheduleWork(draw(), 'outline');
    };
    if (edited && drawnDoc && rows.length) debounce = setTimeout(start, 100);
    else start();
  };
  const close = () => {
    setOpen(false);
    toggle.focus({ preventScroll: true });
  };
  closeButton.addEventListener('click', close);
  filter.addEventListener('input', filterRows);
  toggle.addEventListener('click', event => {
    const opening = hidden();
    setOpen(opening);
    if (opening && event.detail === 0) (currentRow() ?? filter).focus({ preventScroll: true });
  });
  const onResize = () => {
    readSpace(); // ResizeObserver runs after browser layout; the row commit then needs no layout reads.
    const focused = document.activeElement;
    layout();
    invalidateOffsets();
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
    const plain = !e.altKey && !e.metaKey && !e.ctrlKey && !e.shiftKey;
    const inFilter = e.target === filter;
    const inRows = list.contains(e.target as Node);
    if (!hidden() && plain && e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (filter.value) {
        filter.value = '';
        filterRows();
        filter.focus({ preventScroll: true });
        revealRow();
      } else close();
      return;
    }
    if (plain && (inRows || inFilter)) {
      const rows = visibleRows();
      const index = rows.findIndex(({ item }) => item.contains(e.target as Node));
      const dest = e.key === 'ArrowDown' ? Math.min(index + 1, rows.length - 1)
        : e.key === 'ArrowUp' ? (index < 0 ? rows.length - 1 : Math.max(0, index - 1))
        : inRows && e.key === 'Home' ? 0 : inRows && e.key === 'End' ? rows.length - 1 : -1;
      if (dest >= 0 || (inFilter && e.key === 'Enter')) {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Enter') rows[0]?.jump.click();
        else if (rows[dest]) {
          rows[dest].jump.focus({ preventScroll: true });
          revealRow(rows[dest].jump);
        }
        return;
      }
    }
    if (inFilter) {
      // Let the input handle native editing and preserve workbench chords.
      const editing = !e.metaKey && !e.ctrlKey && (e.key.length === 1 ||
        ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key));
      const shortcut = (e.metaKey || e.ctrlKey) && !e.altKey && /^[acvxyz]$/i.test(e.key);
      if (editing || shortcut) e.stopPropagation();
    } else if (plain && (e.key === 'Enter' || e.key === ' ')) e.stopPropagation();
  };
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(onResize);
  observer?.observe(view.dom);
  observer?.observe(body); // The document extent can change outside the editor (for example, backlinks).
  const props = document.querySelector('.md-props');
  if (props) observer?.observe(props);
  view.dom.addEventListener('load', invalidateOffsets, true); // image loads do not bubble
  document.fonts?.addEventListener('loadingdone', invalidateOffsets);
  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onResize);
  window.addEventListener('md-settings', onResize);
  view.dom.addEventListener('md-diagram-mode', onDiagramMode);
  document.addEventListener('mousedown', onDown);
  document.addEventListener('keydown', onKey);
  schedule();
  syncPreviewActions();

  return {
    update: (v: EditorView, prev: EditorState) => {
      view = v;
      if (v.state.doc === prev.doc) {
        if (!cancelDraw && debounce === undefined && changes !== displayedChangeRanges(v.state)) schedule();
        return;
      }
      const proseEdit = plainTextblockEdit(prev.doc, v.state.doc);
      if (proseEdit) {
        if (cancelDraw && !drawnDoc) return; // Local prose preserves the pending tree's rows and labels.
      } else {
        if (quiet()) syncPreviewActions(true, true);
        syncDiagramRoom(v.dom);
      }
      schedule(true, !proseEdit);
    },
    destroy: () => {
      cancelDraw?.();
      cancelMeasure?.();
      cancelDots?.();
      clearTimeout(debounce);
      cancelAnimationFrame(scrollFrame);
      observer?.disconnect();
      rowObserver?.disconnect();
      scrollStateObserver.disconnect();
      syncPreviewActions(false);
      view.dom.removeEventListener('load', invalidateOffsets, true);
      document.fonts?.removeEventListener('loadingdone', invalidateOffsets);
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
