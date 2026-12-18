// Owns delayed block/selection blame and the floating tooltip and history card lifecycle.
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { DEFAULT_SETTINGS, type HostMessage } from '../../protocol';
import { onBlame, onHostMessage } from '../bridge';
import { parse, splitFrontmatter } from '../markdown/markdown';
import { setRefDefs } from '../markdown/nodes/links';
import { sourceProjection } from '../sync';
import { blameBlocks, blockAt, blockAuthors, selectionAuthors, type BlameBlock, type BlockAuthors } from './blameBlocks';
import { isTextRange, selectionTarget, type SelectionTarget } from './selectionRange';
import { mountBlameTooltip, positionBlameTooltip } from './blameTooltip';
import { mountBlameCard, positionBlameCard } from './blameCard';

// SourceMap can normalize untouched source (e.g. mixed lists). Match the
// snapshot's parsed content before using its raw lines, never a stale edit.
function matchesDocument(editor: Editor, source: string, projectedBody: string): boolean {
  const { body } = splitFrontmatter(source);
  const nonTrailing = (doc: PMNode): PMNode[] => {
    const children: PMNode[] = [];
    doc.forEach(node => children.push(node));
    while (children.at(-1)?.type.name === 'paragraph' && !children.at(-1)?.content.size) children.pop();
    return children;
  };
  try {
    const original = nonTrailing(editor.schema.nodeFromJSON(parse(body.replace(/\r\n/g, '\n'))));
    const current = nonTrailing(editor.state.doc);
    return original.length === current.length && original.every((node, i) => node.eq(current[i]));
  } catch { return false; }
  finally { setRefDefs(projectedBody); }
}

interface Target {
  block: BlameBlock;
  pos: number;
  selection: boolean;
}

export function mountBlame(editor: Editor, closeChange?: () => boolean): () => void {
  const dom = editor.view.dom;
  let message: Extract<HostMessage, { type: 'blame' }> | undefined;
  let blocks: BlameBlock[] = [];
  let mappedDoc: PMNode | undefined;
  let selectedText: SelectionTarget | undefined;
  let lastSelection = editor.state.selection;
  let pointer: { left: number; top: number } | undefined;
  let hoverPos: number | undefined;
  let shown: Target | undefined;
  let tooltip: HTMLElement | undefined;
  let card: HTMLElement | undefined;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  let pinned = false;
  let destroyed = false;
  let hoverDelay = DEFAULT_SETTINGS.blameHoverDelay;

  function cancelShow() {
    if (showTimer !== undefined) clearTimeout(showTimer);
    showTimer = undefined;
  }

  function close(focus = false) {
    cancelShow();
    if (hideTimer !== undefined) clearTimeout(hideTimer);
    hideTimer = undefined;
    if (focus && (tooltip?.contains(document.activeElement) || card?.contains(document.activeElement)))
      editor.view.focus();
    tooltip?.remove();
    card?.remove();
    tooltip = card = shown = undefined;
    pinned = false;
  }

  function map() {
    if (mappedDoc === editor.state.doc) return;
    const { doc } = editor.state;
    blocks = [];
    if (message?.lines.length) {
      const projection = sourceProjection();
      const markdown = editor.markdown;
      if (markdown && (message.source === projection.source ||
          (splitFrontmatter(message.source).frontmatter === splitFrontmatter(projection.source).frontmatter &&
            matchesDocument(editor, message.source, projection.body))))
        blocks = blameBlocks(doc, message.source, projection, source => markdown.instance.lexer(source));
    }
    mappedDoc = doc;
    selectedText = undefined;
  }

  function targetAt(pos?: number): Target | undefined {
    map();
    const { doc, selection } = editor.state;
    if (isTextRange(selection) && message && blocks.length) {
      selectedText ??= selectionTarget(doc, selection, blocks, message.source, sourceProjection());
      if (selectedText && (pos === undefined || pos >= selectedText.from && pos <= selectedText.to))
        return { block: selectedText, pos: pos ?? selectedText.anchor, selection: true };
      if (pos === undefined) return;
    }
    const at = pos ?? (selection instanceof NodeSelection ? selection.from : selection.head);
    const block = blockAt(blocks, at);
    if (block) return { block, pos: pos === undefined && selection instanceof NodeSelection ? block.anchor : at, selection: false };
  }

  function layout() {
    frame = undefined;
    if (!tooltip || !shown) return;
    const first = shown.selection ? blockAt(blocks, shown.block.from)?.anchor ?? shown.block.from : shown.block.anchor;
    const line = editor.view.coordsAtPos(shown.pos, shown.selection ? -1 : 1);
    const visible = positionBlameTooltip(tooltip, dom, editor.view.coordsAtPos(first), line);
    if (card) {
      card.style.visibility = visible ? 'visible' : 'hidden';
      if (visible) positionBlameCard(card, tooltip);
    }
  }

  function queueLayout() {
    if (shown && frame === undefined) frame = requestAnimationFrame(layout);
  }

  function keepOpen() {
    cancelShow();
    clearTimeout(hideTimer);
    hideTimer = undefined;
  }

  function reset() {
    pointer = hoverPos = undefined;
    close();
  }

  // Only allow the brief crossing from the text to the hover controls, not a
  // general linger when the user moves to another block or away from the page.
  function towardTooltip(next: { left: number; top: number }) {
    if (!tooltip || !pointer || tooltip.style.visibility !== 'visible') return false;
    const rect = tooltip.getBoundingClientRect();
    const distance = (point: { left: number; top: number }) => Math.hypot(
      Math.max(rect.left - point.left, 0, point.left - rect.right),
      Math.max(rect.top - point.top, 0, point.top - rect.bottom),
    );
    return distance(next) < distance(pointer);
  }

  function crossing(next: { left: number; top: number }) {
    const unchanged = pointer?.left === next.left && pointer?.top === next.top;
    if (!(unchanged && hideTimer !== undefined) && !towardTooltip(next)) return false;
    cancelShow();
    if (hideTimer === undefined) hideTimer = setTimeout(() => {
      close();
      if (hoverPos !== undefined) {
        const target = targetAt(hoverPos);
        if (target) delay(target);
      }
    }, 350);
    pointer = next;
    hoverPos = undefined;
    return true;
  }

  function leave(event: MouseEvent) {
    if (pinned) return;
    if (event.relatedTarget instanceof Node && tooltip?.contains(event.relatedTarget)) {
      keepOpen();
      pointer = hoverPos = undefined;
    } else if (!crossing({ left: event.clientX, top: event.clientY })) reset();
  }

  function openDetails(authors: BlockAuthors) {
    if (!tooltip) return;
    keepOpen();
    pinned = true;
    if (!card) {
      card = mountBlameCard(authors, tooltip, () => close(true));
      card.addEventListener('mouseenter', keepOpen);
      card.addEventListener('mouseleave', leave);
    }
    card.focus({ preventScroll: true });
  }

  function show(target: Target, keyboard = false) {
    if (destroyed || !message) return;
    const authors = (target.selection ? selectionAuthors : blockAuthors)(target.block, message.lines);
    if (!authors) { close(); return; }
    close();
    shown = target;
    tooltip = mountBlameTooltip(authors, () => openDetails(authors), () => { pointer = hoverPos = undefined; close(true); });
    tooltip.addEventListener('mouseenter', keepOpen);
    tooltip.addEventListener('mouseleave', () => { if (!pinned) reset(); });
    tooltip.addEventListener('focusin', keepOpen);
    tooltip.addEventListener('focusout', event => {
      if (event.relatedTarget instanceof Node && tooltip?.contains(event.relatedTarget)) return;
      if (!pinned) reset();
    });
    layout();
    if (keyboard) {
      // Preserve the history shortcut and give keyboard users the tooltip's actual SHA.
      openDetails(authors);
      if (authors.latest.commit && tooltip.style.visibility === 'visible') tooltip.querySelector<HTMLElement>('button')?.focus({ preventScroll: true });
    }
  }

  function sameBlock(a: Target | undefined, b: Target) {
    return !!a && a.block === b.block && a.selection === b.selection;
  }

  function delay(target: Target) {
    cancelShow();
    showTimer = setTimeout(() => show(target), hoverDelay * 1000);
  }

  function transaction({ transaction: tr }: { transaction: import('@tiptap/pm/state').Transaction }) {
    const moved = !lastSelection.eq(tr.selection);
    lastSelection = tr.selection;
    if (tr.docChanged) {
      reset();
      message = mappedDoc = undefined;
      blocks = [];
      selectedText = undefined;
    } else if (moved) {
      reset();
      selectedText = undefined;
    }
  }

  function move(event: MouseEvent) {
    if (pinned) return;
    if (event.buttons) { reset(); return; }
    const point = { left: event.clientX, top: event.clientY };
    const hit = editor.view.posAtCoords(point);
    const pos = hit && hit.inside >= 0 ? hit.pos : undefined;
    const next = pos === undefined ? undefined : targetAt(pos);
    if (next && sameBlock(shown, next)) {
      keepOpen();
    } else if (shown) {
      if (crossing(point)) { hoverPos = pos; return; }
      close();
    }
    // Restart the delay on physical movement, even within the same block.
    if (!pointer || pointer.left !== point.left || pointer.top !== point.top || hoverPos !== pos) {
      cancelShow();
      if (next && !shown) delay(next);
    }
    pointer = point;
    hoverPos = pos;
  }

  function outsideMove(event: MouseEvent) {
    if (pinned || !(event.target instanceof Node) || dom.contains(event.target) || tooltip?.contains(event.target)) return;
    if (pointer && !crossing({ left: event.clientX, top: event.clientY })) reset();
  }

  function key(event: KeyboardEvent) {
    if (!event.defaultPrevented && event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
        event.key === 'Enter' && editor.isFocused) {
      const target = targetAt();
      if (target) {
        event.preventDefault();
        event.stopImmediatePropagation();
        pointer = hoverPos = undefined;
        show(target, true);
      }
      return;
    }
    if (event.key === 'Escape') {
      pointer = hoverPos = undefined;
      const closedChange = closeChange?.();
      if (tooltip || card || closedChange) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
      close(true);
    } else if (editor.isFocused && !event.ctrlKey && !event.metaKey && !event.altKey &&
        (event.key.length === 1 || event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Enter')) reset();
  }

  function scroll(event: Event) {
    if (event.target instanceof Node && card?.contains(event.target)) return;
    reset();
  }

  function outside(event: MouseEvent) {
    if (event.target instanceof Node && !card?.contains(event.target) && !tooltip?.contains(event.target)) {
      reset();
    }
  }

  onHostMessage(next => {
    if (destroyed || next.type !== 'settings') return;
    const configured = next.settings?.blameHoverDelay;
    hoverDelay = typeof configured === 'number' && Number.isFinite(configured)
      ? Math.max(1, Math.min(30, configured)) : DEFAULT_SETTINGS.blameHoverDelay;
    reset();
  });
  onBlame(next => {
    close();
    message = next;
    mappedDoc = undefined;
    selectedText = undefined;
    queueMicrotask(() => {
      if (destroyed) return;
      if (hoverPos !== undefined) {
        const target = targetAt(hoverPos);
        if (target) delay(target);
      }
    });
  });
  editor.on('transaction', transaction);
  dom.addEventListener('mousemove', move);
  dom.addEventListener('mouseleave', leave);
  window.addEventListener('keydown', key, true);
  window.addEventListener('mousedown', outside);
  window.addEventListener('mousemove', outsideMove);
  window.addEventListener('scroll', scroll, { passive: true, capture: true });
  window.addEventListener('md-settings', reset);
  window.addEventListener('resize', queueLayout);
  const resize = new ResizeObserver(queueLayout);
  resize.observe(dom);
  editor.on('destroy', () => {
    destroyed = true;
    close();
    if (frame !== undefined) cancelAnimationFrame(frame);
    resize.disconnect();
    dom.removeEventListener('mousemove', move);
    dom.removeEventListener('mouseleave', leave);
    window.removeEventListener('keydown', key, true);
    window.removeEventListener('mousedown', outside);
    window.removeEventListener('mousemove', outsideMove);
    window.removeEventListener('scroll', scroll, true);
    window.removeEventListener('md-settings', reset);
    window.removeEventListener('resize', queueLayout);
    onBlame(() => {});
  });
  return () => { reset(); message = mappedDoc = undefined; blocks = []; selectedText = undefined; };
}
