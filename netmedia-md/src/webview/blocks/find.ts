// Find works on document text positions, including words broken up by Markdown formatting.
// Highlights are view decorations and navigation never changes the file or the current editor selection.
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { el } from '../menus/popup';
import { revealDetailsAt } from '../markdown/nodes/details';
import { rememberReadingJump } from '../reading/anchors';
import { matchesShortcut } from '../shortcuts';

export type Match = { from: number; to: number };
export function documentMatches(doc: PMNode, value: string): Match[] {
  if (!value || value.length > 256) return [];
  const escaped = value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(escaped, 'giu');
  const matches: Match[] = [];
  doc.descendants((block, pos) => {
    if (matches.length >= 5000) return false;
    if (!block.isTextblock) return true;
    let text = '';
    block.forEach(node => { text += node.isText ? node.text : '\0'.repeat(node.nodeSize); });
    for (const m of text.matchAll(pattern)) {
      matches.push({ from: pos + 1 + m.index, to: pos + 1 + m.index + m[0].length });
      if (matches.length >= 5000) break;
    }
    return false;
  });
  return matches;
}

const highlights = new PluginKey<DecorationSet>('mdDocumentFind');

function findPanel(view: EditorView) {
  const panel = el('div', 'md-document-find');
  panel.setAttribute('role', 'search');
  panel.setAttribute('aria-label', 'Find in document');
  panel.hidden = true;
  const input = el('input', '');
  input.type = 'search';
  input.setAttribute('aria-label', 'Find in document');
  input.placeholder = 'Find in document';
  input.spellcheck = false;
  input.maxLength = 256;
  const status = el('span', 'md-find-count');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const button = (glyph: string, name: string) => {
    const b = el('button', '', glyph);
    b.type = 'button';
    b.setAttribute('aria-label', name);
    b.title = name;
    return b;
  };
  const previous = button('↑', 'Previous match');
  const next = button('↓', 'Next match');
  const close = button('×', 'Close find');
  panel.append(input, status, previous, next, close);
  document.body.append(panel);

  let matches: Match[] = [];
  let active = 0;
  let restore: HTMLElement | undefined;
  let frame = 0;
  const decorate = () => {
    const colours = matches.map(({ from, to }, i) =>
      Decoration.inline(from, to, { class: i === active ? 'md-find-hit md-find-current' : 'md-find-hit' }));
    view.dispatch(view.state.tr.setMeta(highlights, DecorationSet.create(view.state.doc, colours)).setMeta('addToHistory', false));
  };
  const display = (reveal: boolean) => {
    status.textContent = !input.value ? '' : matches.length ? `${active + 1} of ${matches.length}${matches.length === 5000 ? '+' : ''}` : 'No matches';
    previous.disabled = next.disabled = !matches.length;
    decorate();
    if (reveal && matches[active]) {
      rememberReadingJump(view);
      revealDetailsAt(view, matches[active].from);
      view.dom.querySelector('.md-find-current')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  };
  const search = (reveal: boolean) => {
    matches = documentMatches(view.state.doc, input.value);
    const caret = view.state.selection.from;
    const nearby = matches.findIndex(m => m.to > caret);
    active = Math.max(0, nearby);
    display(reveal);
  };
  const advance = (direction: -1 | 1) => {
    if (!matches.length) return;
    active = (active + direction + matches.length) % matches.length;
    display(true);
  };
  const open = () => {
    if (panel.hidden) {
      const focused = document.activeElement;
      restore = focused instanceof HTMLElement && focused !== document.body ? focused : view.dom;
      panel.hidden = false;
      search(false);
    }
    input.focus();
    input.select();
  };
  const dismiss = () => {
    panel.hidden = true;
    matches = [];
    cancelAnimationFrame(frame);
    frame = 0;
    decorate();
    (restore?.isConnected ? restore : view.dom).focus({ preventScroll: true });
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.isComposing || e.defaultPrevented) return;
    const target = e.target;
    if (target instanceof Element && target.closest('dialog')) return;
    if (matchesShortcut(e, 'find')) {
      e.preventDefault(); e.stopPropagation(); open();
    } else if (!panel.hidden && e.key === 'Escape' && target instanceof Node && panel.contains(target)) {
      e.preventDefault(); e.stopPropagation(); dismiss();
    } else if (!panel.hidden && target === input && e.key === 'Enter') {
      e.preventDefault(); e.stopPropagation(); advance(e.shiftKey ? -1 : 1);
    }
  };
  input.addEventListener('input', () => search(true));
  previous.addEventListener('click', () => advance(-1));
  next.addEventListener('click', () => advance(1));
  close.addEventListener('click', dismiss);
  window.addEventListener('md-find', open);
  document.addEventListener('keydown', onKey);
  return {
    update(_view: EditorView, old: EditorView['state']) {
      if (!panel.hidden && view.state.doc !== old.doc && !frame) frame = requestAnimationFrame(() => {
        frame = 0; search(false);
      });
    },
    destroy() {
      cancelAnimationFrame(frame);
      window.removeEventListener('md-find', open);
      document.removeEventListener('keydown', onKey);
      panel.remove();
    },
  };
}

export const DocumentFind = Extension.create({
  name: 'mdDocumentFind',
  addProseMirrorPlugins() {
    return [new Plugin({
      key: highlights,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, old) => tr.getMeta(highlights) ?? old.map(tr.mapping, tr.doc),
      },
      props: { decorations: state => highlights.getState(state) },
      view: findPanel,
    })];
  },
});
