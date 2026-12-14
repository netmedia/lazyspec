// Lay out annotation widgets and project their type colours onto the minimap and change ruler.
import type { Editor } from '@tiptap/core';
import type { AnnotationType, BookmarkAnchor, BookmarkMessage } from '../../protocol';
import { blockAt } from '../blocks/blocks';
import { setBlockGlyphs } from '../annotate/blockTag';
import type { BlockIndex } from './anchors';
import { annotationColors, annotationDecorations } from './annotationDecorations';
import { annotationPopover, type AnnotationActions } from './annotationPopover';
import type { AnnotationMarker } from './annotationMarker';
import { getStripMapping, STRIP_PROJECTION_CHANGED, stripBandGeometry, type StripProjection } from '../minimap/stripMapping';
import { rememberReadingJump } from '../reading/anchors';
import { toast } from '../toast';
import { suggestionCard, suggestionEditor } from './suggestionCard';

type SuggestionTarget = Extract<BookmarkMessage, { type: 'suggestionSave' }>['target'];

export function bookmarkView(editor: Editor, actions: AnnotationActions) {
  const view = editor.view;
  const root = document.createElement('div');
  root.className = 'md-bookmark-gutter';
  root.contentEditable = 'false';
  const cardActions = { edit: actions.edit, review: (id: string, action: 'apply' | 'discard' | 'preview') => actions.reviewSuggestion?.(id, action) };
  const display = annotationDecorations(editor, root, cardActions);
  const buttons = new Map<string, HTMLButtonElement>();
  const layer = document.createElement('div');
  layer.className = 'md-bookmark-ruler-ticks';
  layer.setAttribute('aria-hidden', 'true');
  let markers: AnnotationMarker[] = [];
  let projection: StripProjection | undefined;
  let jumpTimer: ReturnType<typeof setTimeout> | undefined;
  let undo: HTMLButtonElement | undefined;
  let popup: { root: HTMLElement; sync(anchor: BookmarkAnchor, revision: number): void; focus(): void } | undefined;
  let editing: { id: string; draft: boolean } | undefined;
  let anchors: BookmarkAnchor[] = [];
  let index: BlockIndex | undefined;
  let revision = 0;
  let hovered: string | undefined;
  let jumped: string | undefined;
  const emphasize = () => display.emphasize(editing?.id ?? hovered ?? jumped);

  function close(focus: boolean) {
    if (!popup) return;
    popup.root.remove();
    popup = editing = undefined;
    document.removeEventListener('pointerdown', outside, true);
    if (!anchors.length) display.set(anchors, index, false);
    emphasize();
    if (focus) view.focus();
  }
  function outside(event: PointerEvent) {
    if (event.target instanceof Node && !root.contains(event.target)) close(false);
  }

  const renderRuler = () => {
    const track = markers.length ? document.querySelector<HTMLElement>('.md-change-ruler .md-change-marker-track') : null;
    if (!track) { layer.remove(); return; }
    projection = getStripMapping(view.dom)?.projection;
    const height = track.clientHeight;
    const pageHeight = Math.max(1, document.documentElement.scrollHeight);
    const fitted = projection ?? { pageHeight, scaleY: height / pageHeight, dpr: window.devicePixelRatio || 1 };
    const ticks = markers.map(mark => {
      const tick = document.createElement('span');
      const band = stripBandGeometry(mark.top, mark.height, fitted);
      tick.style.top = `${band.top}px`;
      tick.style.height = `${band.height}px`;
      tick.style.backgroundColor = mark.color;
      return tick;
    });
    layer.replaceChildren(...ticks);
    if (layer.parentElement !== track) track.append(layer);
  };
  const mappingChanged = () => {
    if (markers.length && getStripMapping(view.dom)?.projection !== projection) renderRuler();
  };
  const rulerChanged = new MutationObserver(records => {
    if (markers.length && records.some(record => Array.from(record.addedNodes)
      .some(node => node instanceof Element && node.classList.contains('md-change-ruler')))) renderRuler();
  });
  rulerChanged.observe(document.body, { childList: true });
  view.dom.addEventListener(STRIP_PROJECTION_CHANGED, mappingChanged);

  function makeButton(id: string) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'md-bookmark-glyph';
    const chip = document.createElement('span');
    chip.className = 'md-annotation-chip';
    button.append(chip);
    button.addEventListener('mousedown', event => event.preventDefault());
    button.addEventListener('click', () => actions.edit(id));
    button.addEventListener('keydown', event => event.stopPropagation());
    button.addEventListener('pointerenter', () => { hovered = id; emphasize(); });
    button.addEventListener('pointerleave', () => { if (hovered === id) hovered = undefined; emphasize(); });
    buttons.set(id, button);
    root.append(button);
    return button;
  }
  function rectAt(anchor: BookmarkAnchor, at: BlockIndex) {
    const block = at.blocks[anchor.index];
    if (!block) return;
    const range = display.range(anchor.id);
    if (range && !range.node) {
      try {
        const { top, bottom, left } = view.coordsAtPos(range.from);
        if (bottom > top) return new DOMRect(left, top, 1, bottom - top);
      } catch { /* Folded or rendered source falls back to its block. */ }
    }
    const node = view.nodeDOM(range?.node ? range.from : block.pos);
    return node instanceof Element ? node.getBoundingClientRect() : undefined;
  }

  function setAnnotations(next: BookmarkAnchor[], at: BlockIndex | undefined, nextRevision = revision, detached: readonly BookmarkAnchor[] = []) {
    anchors = next;
    index = at;
    revision = nextRevision;
    if (editing && !editing.draft) {
      const current = next.find(anchor => anchor.id === editing?.id) ?? detached.find(anchor => anchor.id === editing?.id);
      if (current) popup?.sync(current, revision);
      else close(root.contains(document.activeElement));
    }
    display.set(anchors, index, Boolean(editing));
  }

  function layout(located: BookmarkAnchor[], at: BlockIndex | undefined, showResolved = false): AnnotationMarker[] {
    if (!located.length && !buttons.size) return [];
    const origin = root.getBoundingClientRect();
    const column = view.dom.getBoundingClientRect().left;
    const { scrollY } = window;
    const theme = getComputedStyle(document.body);
    const colors = new Map<AnnotationType, string>();
    const boxes = located.flatMap(anchor => {
      const rect = at && rectAt(anchor, at);
      if (!rect?.height) return [];
      const annotationType = anchor.type ?? 'bookmark';
      if (!colors.has(annotationType)) {
        const color = theme.getPropertyValue(annotationColors[annotationType]).trim() || theme.getPropertyValue('--accent').trim() || '#4080c0';
        colors.set(annotationType, color);
      }
      return [{ anchor, rect, annotationType, color: colors.get(annotationType)! }];
    });
    const seen = new Set<string>();
    const byBlock = new Map<number, HTMLButtonElement>();
    const rows = new Map<number, number>();
    markers = [];
    for (const { anchor, rect, annotationType, color } of boxes) {
      seen.add(anchor.id);
      const button = buttons.get(anchor.id) ?? makeButton(anchor.id);
      const range = display.range(anchor.id);
      if (range) {
        const node = range.node ? view.state.doc.nodeAt(range.from) : null;
        const pos = node && !node.isLeaf ? range.from + 1 : range.from;
        const block = blockAt(view.state.doc.resolve(pos));
        if (block && !byBlock.has(block.pos)) byBlock.set(block.pos, button);
      }
      const height = Math.min(20, rect.height);
      const row = Math.round(rect.top / 10);
      const overlap = rows.get(row) ?? 0;
      rows.set(row, overlap + 1);
      const space = document.body.hasAttribute('data-md-inline-insert') ? 73 : 52;
      // Use the outer margin for text ranges and the visible element's corner for artwork and cells.
      const targetLeft = Math.max(1, anchor.element ? rect.left - 10 : column - space) + overlap * 16;
      const left = Math.min(window.innerWidth - 18, targetLeft);
      const label = anchor.name || anchor.preview;
      const chip = button.firstElementChild!;
      if (chip.textContent !== (anchor.name ?? '')) chip.textContent = anchor.name ?? '';
      const resolved = anchor.status === 'resolved';
      button.toggleAttribute('data-question', annotationType === 'question');
      button.toggleAttribute('data-resolved', resolved);
      button.toggleAttribute('data-narrow', left < 80 || overlap > 0);
      button.style.setProperty('--chip-width', `${Math.min(160, Math.max(24, left - 12))}px`);
      button.style.setProperty('--annotation-color', color);
      button.title = [annotationType, label, anchor.note].filter(Boolean).join(' · ');
      button.setAttribute('aria-label', `Edit ${annotationType}${label ? ': ' + label : ''}`);
      button.style.left = `${left - origin.left}px`;
      button.style.top = `${rect.top + height / 2 - origin.top}px`;
      if (!resolved || showResolved) markers.push({ kind: 'bookmark', annotationType, label: anchor.name ?? '', color,
        top: rect.top + scrollY, left: rect.left - column, width: 0, height });
    }
    for (const [id, button] of buttons) {
      if (seen.has(id)) continue;
      if (document.activeElement === button) view.dom.focus({ preventScroll: true });
      button.remove();
      buttons.delete(id);
    }
    setBlockGlyphs(editor, byBlock);
    renderRuler();
    return markers.sort((a, b) => a.top - b.top);
  }

  function edit(anchor: BookmarkAnchor, at: BlockIndex, openingRevision: number, mode: 'add' | 'edit' | 'setType' | 'review', target?: SuggestionTarget) {
    close(false);
    editing = { id: anchor.id, draft: mode === 'add' };
    display.set(anchors, at, true);
    emphasize();
    const rect = buttons.get(anchor.id)?.getBoundingClientRect() ?? rectAt(anchor, at);
    if (mode === 'review') {
      const card = suggestionCard(anchor, {
        ...cardActions, review: (id, action) => { close(true); cardActions.review(id, action); },
      }, () => edit(anchor, at, revision, 'edit'));
      card.classList.add('md-pop');
      card.addEventListener('keydown', event => { if (event.key === 'Escape') close(true); });
      popup = { root: card, sync: () => close(true), focus: () => card.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus() };
    } else if (anchor.suggestion) {
      popup = suggestionEditor(anchor, mode === 'add' ? 'add' : 'edit', (proposed, reason) => {
        close(true);
        actions.saveSuggestion?.({ type: 'suggestionSave', id: anchor.id,
          revision, target, proposed, reason });
      }, close);
    } else popup = annotationPopover(anchor, openingRevision, mode, actions, close);
    const panel = popup.root;
    root.append(panel);
    const origin = root.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    const x = Math.max(4, Math.min((rect?.left ?? 4) + 18, window.innerWidth - box.width - 4));
    const y = Math.max(4, Math.min(rect?.top ?? 4, window.innerHeight - box.height - 4));
    panel.style.left = `${x - origin.left}px`;
    panel.style.top = `${y - origin.top}px`;
    document.addEventListener('pointerdown', outside, true);
    popup.focus();
  }

  return {
    setAnnotations, layout, edit,
    removed(restore: () => void, message = 'Annotation removed') {
      toast(message, 5000);
      undo = document.createElement('button');
      undo.className = 'md-external-show';
      undo.type = 'button';
      undo.textContent = 'Undo';
      undo.addEventListener('keydown', event => event.stopPropagation());
      undo.addEventListener('click', () => { undo?.remove(); view.focus(); restore(); }, { once: true });
      document.querySelector('.md-toast.on')?.append(undo);
    },
    reveal(anchor: BookmarkAnchor, at: BlockIndex) {
      const rect = rectAt(anchor, at);
      if (!rect) return;
      let top = rect.top;
      if (anchor.offset && !anchor.position && !anchor.element) {
        try {
          const point = view.coordsAtPos(at.blocks[anchor.index].pos + anchor.offset);
          if (point.top >= rect.top && point.top < rect.bottom) top = point.top;
        } catch { /* Folded source has no visible text position. */ }
      }
      rememberReadingJump(view);
      window.scrollBy({ top: top - window.innerHeight * .3, behavior: 'instant' });
      jumped = anchor.id;
      emphasize();
      clearTimeout(jumpTimer);
      jumpTimer = setTimeout(() => { jumped = undefined; emphasize(); }, 1800);
    },
    dispose() {
      close(false);
      rulerChanged.disconnect();
      view.dom.removeEventListener(STRIP_PROJECTION_CHANGED, mappingChanged);
      clearTimeout(jumpTimer);
      display.dispose();
      buttons.clear();
      setBlockGlyphs(editor, new Map());
      layer.remove();
      undo?.remove();
    },
  };
}
