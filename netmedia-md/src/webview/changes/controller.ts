// Owns the enabled review session, debounced diff computation, and navigation lifecycle.
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { ChangesBaseUnavailable, ReviewRange } from '../../protocol';
import { ghostSourceHash } from '../../shared/ghostSource';
import { onChangesBase, onChangesNavigate, onChangesState, onHostMessage, post } from '../bridge';
import { splitFrontmatter } from '../markdown/markdown';
import { sourceProjection } from '../sync';
import { mountBlame } from './blame';
import { mountClaudeReference } from './claudeReference';
import { authorFor, mountChangeCard, type ChangeAuthors } from './card';
import { classifyBranch } from './branchTone';
import { markGitHistory } from './historyLabel';
import { computeChanges } from './diff';
import { reviewHunks } from './reviewHunks';
import { lf } from './reviewText';
import { sourceBlocks } from './selectionRange';
import { el } from '../menus/popup';
import { mountChangeViewSwitch } from './viewSwitch';
import { showChanges } from './plugin';
import { changeRect, mountRuler } from './ruler';
import { setChangesNavigator, type Change } from './types';

export function mountChanges(editor: Editor): () => void {
  const refreshBlame = mountBlame(editor, closeCard);
  mountClaudeReference(editor);
  const topRow = document.querySelector<HTMLElement>('.md-top-row');
  const viewSwitch = topRow && mountChangeViewSwitch(topRow, 'document');
  const baseLabel = topRow && el('span', 'md-changes-base-status');
  if (topRow && baseLabel) {
    baseLabel.hidden = true;
    baseLabel.setAttribute('role', 'status');
    const path = topRow.querySelector('.md-pathbar');
    if (path) path.after(baseLabel);
    else topRow.prepend(baseLabel);
  }
  let gitBase = false;
  let enabled = false;
  let base: string | null = null;
  let branch = false;
  let head: string | null | undefined;
  let unavailable: ChangesBaseUnavailable | undefined;
  let source = '';
  let baseId: number | undefined;
  let blocked: string | undefined;
  let loaded: { doc: PMNode; body: string; version: number } | undefined;
  let reviewText = '';
  let hunks: ReturnType<typeof reviewHunks> = [];
  let currentBody = '';
  let authors: ChangeAuthors | undefined;
  let changes: Change[] = [];
  let index = -1;
  let cardRequested = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ruler: ReturnType<typeof mountRuler> | undefined;
  let card: HTMLElement | undefined;
  let propertyDiff: HTMLElement | undefined;
  let markersDirty = true;
  let frame: number | undefined;
  let observer: ResizeObserver | undefined;

  const status = () => {
    if (viewSwitch) viewSwitch.hidden = !enabled || !gitBase || !changes.length;
    post({ type: 'changesStatus', current: index + 1, total: changes.length });
  };
  function showBaseStatus() {
    if (!baseLabel) return;
    const state = enabled ? unavailable : undefined;
    baseLabel.hidden = !state;
    const label = state?.label ?? '';
    const detail = state?.detail ?? '';
    if (baseLabel.textContent !== label) baseLabel.textContent = label;
    if (baseLabel.title !== detail) baseLabel.title = detail;
  }
  function clearUi() {
    propertyDiff?.remove();
    propertyDiff = undefined;
    ruler?.root.remove();
    ruler = undefined;
    card?.remove();
    card = undefined;
  }

  function layout() {
    frame = undefined;
    // While a recompute is pending the old ruler stays put: its positions may be past the edited doc.
    if (markersDirty && changes.length) { ruler?.positionMarkers(); markersDirty = false; }
    ruler?.layoutThumb();
    const change = changes[index];
    if (!card || !change) return;
    const rect = changeRect(editor, change);
    card.style.visibility = rect.bottom < 0 || rect.top > window.innerHeight ? 'hidden' : '';
    const right = document.documentElement.clientWidth - 24;
    const column = editor.view.dom.getBoundingClientRect();
    const rightRoom = right - column.right - 8;
    const leftRoom = column.left - 16;
    const besideRight = rightRoom >= 220;
    const besideLeft = !besideRight && leftRoom >= 220;
    const beside = besideRight || besideLeft;
    card.style.maxWidth = beside ? `${besideRight ? rightRoom : leftRoom}px` : '';
    card.style.maxHeight = '';
    const width = card.offsetWidth;
    const left = besideRight ? column.right + 8 : besideLeft ? column.left - width - 8
      : Math.max(8, Math.min(column.left, right - width));
    const below = rect.bottom + 8;
    const belowRoom = window.innerHeight - 8 - below;
    const aboveRoom = rect.top - 16;
    // Prefer below; use above if it is the only place the full card fits.
    const useBelow = belowRoom >= card.offsetHeight || belowRoom >= aboveRoom;
    const available = useBelow ? belowRoom : aboveRoom;
    if (!beside && available >= 40) card.style.maxHeight = `${available}px`;
    const height = card.offsetHeight;
    const top = beside ? rect.top : useBelow ? below : rect.top - height - 8;
    const clamped = Math.max(8, Math.min(top, window.innerHeight - height - 8));
    if (!beside && clamped < rect.bottom && clamped + height > rect.top) card.style.visibility = 'hidden';
    card.style.left = `${left}px`;
    card.style.top = `${clamped}px`;
  }

  function queueLayout() {
    if ((ruler || card) && frame === undefined) frame = requestAnimationFrame(layout);
  }

  function resize() {
    markersDirty = true;
    queueLayout();
  }

  function closeCard() {
    const wasOpen = !!card;
    cardRequested = false;
    if (card?.contains(document.activeElement)) editor.view.focus();
    card?.remove();
    card = undefined;
    return wasOpen;
  }

  function render(jump = false, updateDecorations = true) {
    const focusedMarker = ruler?.root.contains(document.activeElement);
    clearUi();
    const current = changes[index];
    if (updateDecorations) showChanges(editor, changes, current?.id, select, currentBody, gitBase);
    if (changes.length) {
      const property = current?.detail === 'property' ? current : changes.find(change => change.detail === 'property');
      if (property) {
        const propertyMark = document.querySelector<HTMLElement>('.md-props');
        if (propertyMark) {
          propertyDiff = el('div', 'md-change-properties');
          for (const change of changes.filter(c => c.detail === 'property')) {
            const row = el('div', 'md-change-property md-change-block');
            row.dataset.kind = change.kind;
            if (change.origin === 'branch') row.classList.add('md-change-branch');
            row.dataset.changeId = String(change.id);
            row.append(el('span', '', (change.note ?? '') + ': '));
            if (change.previousValue !== undefined) {
              const previous = el('span', 'md-change-removed', change.previousValue);
              row.append(gitBase ? markGitHistory(previous) : previous);
            }
            if (change.previousValue !== undefined && change.currentValue !== undefined) row.append(document.createTextNode(' → '));
            if (change.currentValue !== undefined) row.append(el('span', 'md-change-inserted', change.currentValue));
            propertyDiff.append(row);
          }
          propertyMark.after(propertyDiff);
        }
      }
      markersDirty = true;
      ruler = mountRuler(editor, changes, current?.id, authors, select);
      if (focusedMarker) ruler.root.querySelector<HTMLElement>('[aria-current="true"]')?.focus({ preventScroll: true });
      if (current && cardRequested) {
        const { ranges } = hunks[index];
        const unavailable = blocked ?? (baseId === undefined || (branch && head === undefined) ? 'The comparison base is unavailable.' : undefined);
        card = mountChangeCard(editor, current, index, changes.length, authorFor(current, authors), source, closeCard, {
          acceptReason: unavailable ?? (gitBase ? undefined : 'Choose a Git comparison base in a Git repository to accept changes.'),
          rejectReason: unavailable,
          run: action => requestReview(action, ranges),
        }, gitBase);
      }
      if (jump && current) {
        const rect = changeRect(editor, current);
        window.scrollBy({ top: Math.max(rect.top - window.innerHeight / 3, rect.bottom - window.innerHeight / 2), behavior: 'instant' });
      }
    }
    status();
    queueLayout();
  }

  function select(id: number, jump = true) {
    const next = changes.findIndex(change => change.id === id);
    if (!enabled || next < 0) return;
    // Only removed blocks depend on the current index; rebuilding every
    // inline decoration here can replace the text node under a native click.
    const updateDecorations = changes[index]?.kind === 'removed' || changes[next].kind === 'removed';
    index = next;
    cardRequested = true;
    render(jump, updateDecorations);
  }

  function navigate(dir: 1 | -1): boolean {
    if (!enabled || !changes.length) return false;
    const next = index < 0 ? (dir === 1 ? 0 : changes.length - 1) : (index + dir + changes.length) % changes.length;
    select(changes[next].id);
    return true;
  }

  // The host may have loaded Markdown that the visual serializer normalizes.
  // Match sync's identity check so an untouched body retains its original spelling.
  function currentSource(projection: ReturnType<typeof sourceProjection>): string {
    const source = loaded?.doc === editor.state.doc
      ? splitFrontmatter(projection.source).frontmatter + loaded.body : projection.source;
    return lf(source);
  }

  function requestReview(action: 'accept' | 'reject', ranges: ReviewRange[] | 'all') {
    if (!enabled || base === null || baseId === undefined || blocked || (action === 'accept' && !gitBase)) return;
    const projection = sourceProjection();
    const text = currentSource(projection);
    if (branch) {
      if (head === undefined || (head ?? '') === text) return;
      if (ranges === 'all') {
        if (text !== reviewText || timer !== undefined) recompute();
        ranges = hunks.flatMap(hunk => hunk.ranges).sort((a, b) => a.baseFrom - b.baseFrom || a.from - b.from);
        // The host expands 'all' against HEAD when the explicit selection exceeds its wire limit.
        if (ranges.length > 65_536) ranges = 'all';
      }
    }
    if (ranges !== 'all' && !ranges.length) return;
    if (ranges !== 'all' && text !== reviewText) { schedule(); return; }
    projection.flush();
    post({ type: 'changesReview', action, baseId, sourceHash: ghostSourceHash(text), ranges });
    closeCard();
  }

  function recompute() {
    clearTimeout(timer);
    timer = undefined;
    if (!enabled) return;
    if (base === null) hunks = [];
    else {
      const projection = sourceProjection();
      reviewText = currentSource(projection);
      currentBody = splitFrontmatter(reviewText).body;
      // A null HEAD denotes a path absent from that commit. Its two-way review starts empty.
      const reviewBase = head === null ? '' : head ?? base;
      const threeWay = typeof head === 'string';
      const all = computeChanges(editor.state.doc, head === null ? '' : base, reviewText, threeWay);
      const projected = threeWay ? classifyBranch(all, computeChanges(editor.state.doc, reviewBase, reviewText, true)) : all;
      let anchors: ReturnType<typeof sourceBlocks> | undefined;
      const positionAtLine = (line: number) => {
        anchors ??= sourceBlocks(editor, reviewText, projection);
        let low = 0, high = anchors.length;
        while (low < high) {
          const mid = (low + high) >>> 1;
          if (anchors[mid].lines.from <= line) low = mid + 1;
          else high = mid;
        }
        return anchors[low - 1]?.anchor ?? 0;
      };
      hunks = branch && head === undefined ? projected.changes.map(change => ({ change, ranges: [] }))
        : reviewHunks(reviewBase, reviewText, projected.changes, positionAtLine);
    }
    changes = hunks.map(hunk => hunk.change);
    index = changes.length ? Math.min(index, changes.length - 1) : -1;
    render();
  }

  function schedule() {
    if (!enabled || base === null) return;
    // Never let stale positions drive review actions or navigation while the next diff is pending.
    // The ruler stays (its clicks no-op with no changes) so typing does not flash it; render() replaces it.
    closeCard();
    propertyDiff?.remove();
    propertyDiff = undefined;
    changes = [];
    clearTimeout(timer);
    timer = setTimeout(recompute, 200);
  }

  let lastSelection = editor.state.selection;
  const transaction = ({ transaction: tr }: { transaction: import('@tiptap/pm/state').Transaction }) => {
    const moved = !lastSelection.eq(tr.selection);
    lastSelection = tr.selection;
    if (tr.docChanged) schedule();
    else if (moved && cardRequested) {
      const change = changes[index];
      if (!change || tr.selection.head < change.from || tr.selection.head > change.to) closeCard();
    }
  };

  function outside(event: MouseEvent) {
    if (event.target instanceof Node && !card?.contains(event.target)) closeCard();
  }

  function markedClick(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const mark = event.target.closest<HTMLElement>('.md-change-inserted[data-change-id], .md-change-link[data-change-id], .md-change-removed[data-change-id]');
    if (!mark || !editor.view.dom.contains(mark)) return;
    const id = Number(mark.dataset.changeId);
    // Let the native caret/widget handler complete before replacing decorations.
    queueMicrotask(() => { if (enabled && mark.isConnected) select(id, false); });
  }

  function toggle(next: boolean) {
    if (enabled === next) return;
    enabled = next;
    showBaseStatus();
    if (enabled) {
      editor.on('transaction', transaction);
      window.addEventListener('scroll', queueLayout, { passive: true });
      window.addEventListener('resize', resize);
      lastSelection = editor.state.selection;
      window.addEventListener('mousedown', outside, true);
      editor.view.dom.addEventListener('click', markedClick, true);
      observer = new ResizeObserver(resize);
      observer.observe(editor.view.dom);
      const page = editor.view.dom.closest('.md-page');
      if (page) observer.observe(page);
      // The initial host update may still be applying its source map.
      schedule();
    } else {
      editor.off('transaction', transaction);
      window.removeEventListener('scroll', queueLayout);
      window.removeEventListener('resize', resize);
      window.removeEventListener('mousedown', outside, true);
      editor.view.dom.removeEventListener('click', markedClick, true);
      observer?.disconnect();
      observer = undefined;
      clearTimeout(timer);
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      changes = [];
      index = -1;
      cardRequested = false;
      base = null;
      head = undefined;
      branch = false;
      unavailable = undefined;
      authors = undefined;
      currentBody = reviewText = '';
      hunks = [];
      clearUi();
      showChanges(editor, [], undefined, select);
      status();
    }
  }

  onChangesBase(message => {
    const normalized = message.text === null ? null : lf(message.text);
    const nextHead = message.source !== 'branch' ? undefined
      : typeof message.head === 'string' ? lf(message.head) : message.head;
    if (base !== normalized || source !== message.label || head !== nextHead) { index = -1; cardRequested = false; }
    baseId = message.baseId;
    blocked = message.blocked;
    gitBase = message.source !== 'save' && message.text !== null;
    base = normalized;
    branch = message.source === 'branch';
    head = nextHead;
    unavailable = message.unavailable;
    source = message.label;
    authors = message.authors;
    showBaseStatus();
    if (enabled) recompute();
  });
  onHostMessage(message => {
    if (editor.isDestroyed) return;
    if (message.type === 'update') {
      // Sync applies the host update in this dispatch, after our handler.
      queueMicrotask(() => {
        if (!editor.isDestroyed && (!loaded || message.version >= loaded.version)) {
          loaded = { doc: editor.state.doc, body: splitFrontmatter(message.markdown).body, version: message.version };
        }
      });
    } else if (message.type === 'changesReviewAll') requestReview(message.action, 'all');
  });
  onChangesState(message => toggle(message.enabled));
  onChangesNavigate(navigate);
  setChangesNavigator(navigate);
  editor.on('destroy', () => {
    viewSwitch?.remove();
    baseLabel?.remove();
    if (!enabled) return;
    enabled = false;
    clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    observer?.disconnect();
    clearUi();
    window.removeEventListener('scroll', queueLayout);
    window.removeEventListener('resize', resize);
    window.removeEventListener('mousedown', outside, true);
    editor.view.dom.removeEventListener('click', markedClick, true);
  });
  return () => { schedule(); refreshBlame(); };
}
