// Read-only comparison chrome, aligned scrolling, navigation and shared change cards.
import { onHostMessage, post } from '../bridge';
import { anchorSlug, slugs } from '../../shared/slug';
import { el, svg } from '../menus/popup';
import { applySettings, mountViewSettings } from '../settings';
import { authorFor, authorLabel, mountChangeCard, type ChangeAuthors } from '../changes/card';
import { GIT_READ_ONLY } from '../changes/historyLabel';
import { markerGeometry, separateMarkers, markerColour } from '../changes/ruler';
import { mountChangeViewSwitch } from '../changes/viewSwitch';
import { buildCompareRows } from './rows';
import { renderRow } from './rowRender';
import { mountCompareHover, type HoverTarget } from './hover';
import { createReviewKeys } from './reviewIdentity';
import compareCss from './view.css';

type Side = 'original' | 'modified';
type Row = ReturnType<typeof renderRow>;
type Review = { rows: Row[]; change: Row['model']['changes'][number]; key: string };
const label = (kind: Review['change']['kind']) => kind[0].toUpperCase() + kind.slice(1);

function button(text: string, action: () => void) {
  const btn = el('button', 'md-compare-button', text);
  btn.type = 'button';
  btn.addEventListener('click', action);
  btn.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  return btn;
}

function pane(side: Side, name: string) {
  const shell = el('section', 'md-compare-side');
  const heading = el('h2', 'md-compare-heading', name);
  const scroll = el('div', 'md-compare-scroll md-page');
  scroll.tabIndex = 0;
  scroll.setAttribute('role', 'region');
  scroll.setAttribute('aria-label', name);
  scroll.addEventListener('click', event => {
    const href = (event.target as Element).closest('a')?.getAttribute('href');
    if (href == null) return;
    event.preventDefault();
    if (href.startsWith('#')) {
      const headings = [...scroll.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(heading => heading.textContent?.trim());
      const index = slugs(headings.map(heading => heading.textContent ?? '')).indexOf(anchorSlug(href));
      headings[index]?.scrollIntoView({ block: 'start' });
    } else if (href) post({ type: 'compareOpenLink', side, href });
  });
  shell.append(heading, scroll);
  return { shell, heading, scroll };
}

export function mountCompare(host: HTMLElement) {
  document.head.append(Object.assign(el('style', ''), { textContent: compareCss }));
  host.classList.add('md-compare');
  const tools = el('header', 'md-compare-tools');
  const historyLabel = el('span', 'md-compare-history-label', GIT_READ_ONLY);
  historyLabel.hidden = true;
  const panes = el('div', 'md-compare-panes');
  const original = pane('original', 'Original · read-only');
  const modified = pane('modified', 'Your file · working tree');
  const gutter = el('div', 'md-compare-gutter');
  const gutterScroll = el('div', 'md-compare-gutter-scroll');
  gutter.append(el('div', 'md-compare-gutter-heading'), gutterScroll);
  const overview = el('div', 'md-compare-overview');
  overview.setAttribute('role', 'group');
  overview.setAttribute('aria-label', 'Change overview');
  const lanes = { original: el('div', 'md-compare-lane'), modified: el('div', 'md-compare-lane') };
  overview.append(lanes.original, lanes.modified);
  panes.append(original.shell, gutter, modified.shell, overview);

  const status = el('div', 'md-compare-status', 'Loading comparison…');
  status.setAttribute('role', 'status');
  const syncLabel = el('label', 'md-compare-toggle', 'Sync scrolling');
  const sync = el('input', '');
  sync.type = 'checkbox';
  sync.checked = true;
  syncLabel.prepend(sync);
  let anchor: HTMLElement = modified.scroll;
  let localPreference = false;
  const jumpPositions = new Map<HTMLElement, number>();
  const moveScroll = (pane: HTMLElement, top: number) => {
    pane.scrollTop = top;
    jumpPositions.set(pane, pane.scrollTop);
  };
  const scrollToMatch = (source: HTMLElement) => {
    const expected = jumpPositions.get(source);
    jumpPositions.delete(source);
    if (expected !== undefined && Math.abs(expected - source.scrollTop) <= 1) {
      gutterScroll.scrollTop = original.scroll.scrollTop;
      return;
    }
    anchor = source;
    if (sync.checked) {
      const other = source === original.scroll ? modified.scroll : original.scroll;
      if (Math.abs(other.scrollTop - source.scrollTop) > 1) moveScroll(other, source.scrollTop);
    }
    gutterScroll.scrollTop = original.scroll.scrollTop;
  };
  sync.addEventListener('change', () => {
    localPreference = true;
    jumpPositions.clear();
    post({ type: 'compareScroll', enabled: sync.checked });
    if (sync.checked) moveScroll(anchor === original.scroll ? modified.scroll : original.scroll, anchor.scrollTop);
    gutterScroll.scrollTop = original.scroll.scrollTop;
  });
  for (const side of [original, modified]) side.scroll.addEventListener('scroll', () => scrollToMatch(side.scroll), { passive: true });

  let rows: Row[] = [];
  let reviews: Review[] = [];
  const reviewKeys = createReviewKeys();
  let active = -1;
  let card: HTMLElement | undefined;
  const hover = mountCompareHover(host);
  let authors: ChangeAuthors | undefined;
  let source = '';
  let markers: { button: HTMLButtonElement; row: Row; side: Side; index: number }[] = [];
  let overviewFrame = 0;
  function closeCard() { card?.remove(); card = undefined; }
  function showCard() {
    const review = reviews[active];
    if (!review) { closeCard(); return; }
    const next = mountChangeCard(undefined, review.change, active, reviews.length, authorFor(review.change, authors), source, closeCard, '', !historyLabel.hidden);
    if (card) { card.replaceChildren(...next.childNodes); next.remove(); }
    else card = next;
    card.classList.add('md-compare-card');
  }
  const targetFor = (row: Row, side: Side, index: number) => {
    const cell = row[side];
    const specific = cell.content.querySelector<HTMLElement>(`[data-compare-change="${reviews[index].change.id}"]`) ?? cell.content;
    return specific.querySelector<HTMLElement>('mark, .md-compare-element') ?? (specific === cell.content ? cell.row : specific);
  };
  const topFor = (row: Row, side: Side, index: number) => {
    const scroll = side === 'original' ? original.scroll : modified.scroll;
    return targetFor(row, side, index).getBoundingClientRect().top - scroll.getBoundingClientRect().top + scroll.scrollTop;
  };
  const updateOverview = () => {
    if (overviewFrame || !markers.length) return;
    overviewFrame = requestAnimationFrame(() => {
      overviewFrame = 0;
      for (const side of ['original', 'modified'] as const) {
        const pane = side === 'original' ? original : modified;
        const lane = lanes[side];
        const items = markers.filter(marker => marker.side === side);
        const height = lane.clientHeight;
        const geometry = separateMarkers(items.map(({ row, index }) => {
          const top = topFor(row, side, index);
          return markerGeometry(top, Math.max(1, pane.scroll.scrollHeight), height, index === active);
        }), height);
        items.forEach(({ button }, i) => {
          button.style.top = geometry[i].top + 'px';
          button.style.height = geometry[i].height + 'px';
        });
      }
      hover.position();
    });
  };
  const setCurrent = (index: number, current: boolean) => {
    const review = reviews[index];
    if (!review) return;
    for (const marker of markers.filter(marker => marker.index === index)) {
      if (current) marker.button.setAttribute('aria-current', 'true');
      else marker.button.removeAttribute('aria-current');
    }
    for (const row of review.rows) for (const side of [row.original.row, row.modified.row]) {
      side.classList.toggle('md-compare-current', current);
      if (!side.hasAttribute('aria-hidden')) {
        if (current) side.setAttribute('aria-current', 'true');
        else side.removeAttribute('aria-current');
      }
    }
  };
  const select = (index: number) => {
    setCurrent(active, false);
    active = index;
    setCurrent(active, true);
    status.textContent = `Change ${active + 1} of ${reviews.length} · ${label(reviews[active].change.kind)}`;
    updateOverview();
  };
  const openWord = (index: number) => { select(index); showCard(); };
  const jump = (index: number, open = true, target?: Row) => {
    hover.close();
    closeCard();
    select(index);
    const review = reviews[active];
    const row = target ?? review.rows.find(row => row.model.modified) ?? review.rows[0];
    // Moves are the exception to aligned scrolling: reveal both actual
    // positions on navigation, then resume sync on the next manual scroll.
    const independently = !sync.checked || review.change.kind === 'moved';
    const left = independently ? review.rows.find(r => r.model.original) ?? row : row;
    const right = independently ? review.rows.find(r => r.model.modified) ?? row : row;
    const leftTop = topFor(left, 'original', index), rightTop = topFor(right, 'modified', index);
    moveScroll(original.scroll, (independently ? leftTop : Math.min(leftTop, rightTop)) - 6);
    moveScroll(modified.scroll, (independently ? rightTop : Math.min(leftTop, rightTop)) - 6);
    gutterScroll.scrollTop = original.scroll.scrollTop;
    if (open) showCard();
  };
  const go = (direction: -1 | 1) => {
    if (!reviews.length) return;
    jump(active < 0 ? (direction > 0 ? 0 : reviews.length - 1) : (active + direction + reviews.length) % reviews.length);
  };
  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && (card || hover.isOpen())) { hover.close(); closeCard(); event.preventDefault(); event.stopPropagation(); }
    else if (event.key === 'F5' && event.altKey && !event.ctrlKey && !event.metaKey && reviews.length) {
      event.preventDefault(); event.stopPropagation(); go(event.shiftKey ? -1 : 1);
    }
  }, true);
  window.addEventListener('pointerdown', event => {
    if (!(event.target instanceof Node) || hover.contains(event.target)) return;
    if (card && !card.contains(event.target)) closeCard();
    hover.dismiss(event);
  }, true);
  const markerTitle = (index: number) => {
    const { change } = reviews[index];
    return `${label(change.kind)} · Change ${index + 1} of ${reviews.length} · ${authorLabel(authorFor(change, authors))}`;
  };
  const renderOverview = () => {
    const targets: HoverTarget[] = [];
    for (const lane of Object.values(lanes)) lane.replaceChildren();
    markers = reviews.flatMap((review, index) => {
      const { change } = review;
      const colour = markerColour(change, range => range.to - range.from);
      return review.rows.flatMap(row => (['original', 'modified'] as const).flatMap(side => {
        const tone = change.kind === 'moved' ? 'moved' : side === 'original' ? 'removed' : 'added';
        if (!row.model[side]) return [];
        if (!colour.tones.includes(tone)) {
          if (change.kind !== 'changed') return [];
          const target = targetFor(row, side, index);
          const mark = side === 'original' ? '.md-compare-word-deleted' : '.md-compare-word-added';
          if (!target.matches(mark) && !target.querySelector(mark)) return [];
        }
        const title = markerTitle(index);
        const control = button('', () => jump(index, true, row));
        control.className = 'md-change-marker md-compare-marker';
        control.dataset.tone = tone;
        targets.push({ key: `${review.key}:tick:${side}:${review.rows.indexOf(row)}`, element: control,
          kind: 'tick', title, open: () => jump(index, true, row) });
        control.setAttribute('aria-label', title);
        if (index === active) control.setAttribute('aria-current', 'true');
        control.tabIndex = -1;
        lanes[side].append(control);
        return [{ button: control, row, side, index }];
      }));
    });
    const byChange = new Map(reviews.map((review, index) => [review.change.id, index]));
    for (const row of rows) for (const side of ['original', 'modified'] as const) {
      const cell = row[side];
      if (!row.model[side]) continue;
      const items = cell.content.querySelectorAll<HTMLElement>('mark.md-compare-word-added, mark.md-compare-word-deleted, .md-compare-element, .md-compare-moved-element, .md-compare-values');
      const candidates = items.length ? [...items] : row.model.kind !== 'equal' && row.model.kind !== 'changed' ? [cell.row] : [];
      candidates.forEach((element, ordinal) => {
        const id = element.closest<HTMLElement>('[data-compare-change]')?.dataset.compareChange;
        const change = row.model.changes.find(change => String(change.id) === id) ?? row.model.changes[0];
        const index = change && byChange.get(change.id);
        if (index === undefined) return;
        const review = reviews[index];
        targets.push({ key: `${review.key}:word:${side}:${review.rows.indexOf(row)}:${ordinal}`,
          element, kind: 'word', title: '', open: () => openWord(index) });
      });
    }
    hover.replaceTargets(targets);
    updateOverview();
  };
  const navigation = el('div', 'md-compare-navigation');
  navigation.setAttribute('role', 'group');
  navigation.setAttribute('aria-label', 'Change navigation');
  const arrow = (name: string, direction: -1 | 1, path: string) => {
    const control = button('', () => go(direction));
    control.title = name;
    control.setAttribute('aria-label', name);
    control.append(svg(path, 'M12 5v14'));
    return control;
  };
  const prev = arrow('Previous change', -1, 'M6 11l6-6 6 6');
  const next = arrow('Next change', 1, 'M6 13l6 6 6-6');
  prev.disabled = next.disabled = true;
  navigation.append(prev, next, status);
  tools.append(navigation, syncLabel, button('Open Source Diff', () => post({ type: 'compareSource' })), historyLabel);
  host.append(tools, panes);
  mountViewSettings(tools);
  const viewSwitch = mountChangeViewSwitch(tools, 'compare');

  const measure = (affected = rows) => {
    const tableRows = affected.flatMap(row => row.tableRows);
    for (const pair of tableRows) for (const cell of pair) cell.style.height = '';
    const tableHeights = tableRows.map(pair => Math.ceil(Math.max(...pair.map(row => row.getBoundingClientRect().height))));
    tableRows.forEach((pair, i) => { for (const row of pair) row.style.height = tableHeights[i] + 'px'; });
    const heights = affected.map(row => Math.ceil(Math.max(row.original.content.getBoundingClientRect().height, row.modified.content.getBoundingClientRect().height)));
    affected.forEach((row, index) => {
      const height = `${heights[index]}px`;
      row.original.row.style.minHeight = row.modified.row.style.minHeight = row.gutter.style.height = height;
    });
  };
  const measuredRows = new WeakMap<Element, Row>();
  const affected = new Set<Row>();
  let measureFrame = 0;
  const observer = new ResizeObserver(entries => {
    for (const { target } of entries) {
      const row = measuredRows.get(target);
      if (row) affected.add(row);
    }
    if (measureFrame) return;
    measureFrame = requestAnimationFrame(() => {
      measureFrame = 0;
      measure([...affected]);
      affected.clear();
      updateOverview();
    });
  });
  function resetMeasurement() {
    observer.disconnect();
    cancelAnimationFrame(measureFrame);
    measureFrame = 0;
    affected.clear();
  }
  let shown: [string, string] | undefined;
  onHostMessage(message => {
    if (message.type === 'settings') { applySettings(message.settings); return; }
    if (message.type === 'compareError') {
      historyLabel.hidden = true;
      shown = undefined;
      viewSwitch.hidden = true;
      closeCard();
      hover.close();
      resetMeasurement();
      for (const pane of [original, modified]) pane.scroll.replaceChildren();
      gutterScroll.replaceChildren();
      rows = []; reviews = []; active = -1;
      renderOverview();
      prev.disabled = next.disabled = true;
      status.textContent = message.message;
      return;
    }
    if (message.type !== 'compareDocument') return;
    historyLabel.hidden = !message.gitOnly;
    viewSwitch.hidden = !message.canOpenDocument;
    source = message.originalLabel ?? 'Original · read-only';
    original.heading.textContent = original.heading.title = source;
    modified.heading.textContent = modified.heading.title = message.modifiedLabel ?? 'Your file · working tree';
    authors = message.authors;
    if (!localPreference) sync.checked = message.syncScroll;
    if (shown?.[0] === message.original && shown[1] === message.modified) {
      for (const { button, index } of markers) button.setAttribute('aria-label', markerTitle(index));
      hover.updateTitles(element => element.getAttribute('aria-label') ?? undefined);
      if (card) showCard();
      return;
    }
    const selectedKey = reviews[active]?.key;
    jumpPositions.clear();
    shown = [message.original, message.modified];
    const positions = [original.scroll.scrollTop, modified.scroll.scrollTop];
    const hadChanges = reviews.length > 0;
    rows = buildCompareRows(message.original, message.modified).map(model => renderRow(model, [message.originalBase, message.modifiedBase]));
    resetMeasurement();
    for (const side of ['original', 'modified'] as const) {
      const children = document.createDocumentFragment();
      for (const row of rows) {
        children.append(row[side].row);
        measuredRows.set(row[side].content, row);
        observer.observe(row[side].content);
        for (const pair of row.tableRows) {
          const tableRow = pair[side === 'original' ? 0 : 1];
          measuredRows.set(tableRow, row);
          observer.observe(tableRow);
        }
      }
      (side === 'original' ? original : modified).scroll.replaceChildren(children);
    }
    const gutterRows = document.createDocumentFragment();
    for (const row of rows) gutterRows.append(row.gutter);
    gutterScroll.replaceChildren(gutterRows);
    measure();
    moveScroll(original.scroll, positions[0]);
    moveScroll(modified.scroll, positions[1]);
    gutterScroll.scrollTop = positions[0];
    const byId = new Map<number, Review>();
    for (const row of rows) for (const change of row.model.changes) {
      const review = byId.get(change.id);
      if (review) review.rows.push(row);
      else byId.set(change.id, { change, rows: [row], key: '' });
    }
    reviews = [...byId.values()];
    const keys = reviewKeys(reviews.map(review => ({ change: review.change, rows: review.rows.map(row => row.model) })));
    reviews.forEach((review, index) => { review.key = keys[index]; });
    active = reviews.findIndex(review => review.key === selectedKey);
    renderOverview();
    prev.disabled = next.disabled = !reviews.length;
    if (active >= 0) { select(active); if (card) showCard(); }
    else if (message.autoJump && reviews.length && !hadChanges) jump(0, false);
    else {
      closeCard();
      status.textContent = reviews.length ? `${reviews.length} ${reviews.length === 1 ? 'change' : 'changes'}`
      : message.original === message.modified ? 'No differences.'
        : 'No rendered differences. Open the source diff to see formatting or whitespace changes.';
    }
  });
  post({ type: 'ready' });
}
