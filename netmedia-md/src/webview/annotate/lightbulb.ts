// Offer annotation actions at the start of the selected text.
import type { Editor, EditorEvents } from '@tiptap/core';
import { AllSelection, Selection, TextSelection } from '@tiptap/pm/state';
import type { AnnotationType } from '../../protocol';
import { annotationTarget, type AnnotationTarget } from '../bookmarks/navigation';
import { I } from '../menus/icons';
import { Popup, closeOnOutside, el } from '../menus/popup';

type SelectionAction = { action: 'add'; annotationType: Exclude<AnnotationType, 'bookmark' | 'suggestion'> }
  | { action: 'toggle' | 'suggest' | 'copyWithNotes' };
const ACTIONS: ReadonlyArray<SelectionAction & { title: string; icon: () => SVGElement }> = [
  { title: 'Comment', action: 'add', annotationType: 'comment', icon: I.comment },
  { title: 'Bookmark', action: 'toggle', icon: I.bookmark },
  { title: 'Todo', action: 'add', annotationType: 'todo', icon: I.todo },
  { title: 'Bug', action: 'add', annotationType: 'bug', icon: I.bug },
  { title: 'Question', action: 'add', annotationType: 'question', icon: I.question },
  { title: 'Note', action: 'add', annotationType: 'note', icon: I.note },
  { title: 'Suggest Edit…', action: 'suggest', icon: I.suggestEdit },
  { title: 'Copy with Notes for AI', action: 'copyWithNotes', icon: I.copy },
];

export function mountAnnotationLightbulb(editor: Editor, run: (action: SelectionAction, target: AnnotationTarget) => void) {
  const view = editor.view;
  const { dom } = view;
  const mac = /Mac/i.test(navigator.platform);
  const label = `Annotation actions (${mac ? '⌘.' : 'Ctrl+.'})`;
  const button = el('button', 'md-annotation-bulb');
  button.type = 'button';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-keyshortcuts', mac ? 'Meta+.' : 'Control+.');
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.append(I.lightbulb());
  button.hidden = true;
  dom.after(button);

  let frame = 0;
  let scrolling = false;
  let openOnFrame = false;
  let menu: Popup | undefined;
  let positioned: { from: number; doc: typeof view.state.doc } | undefined;
  const listeners = new AbortController();
  const { signal } = listeners;

  function range() {
    const { selection, doc } = view.state;
    if (editor.isEditable && !(selection instanceof TextSelection || selection instanceof AllSelection)) return;
    const target = annotationTarget(editor, true);
    if (target.node || target.from >= target.to) return;
    const start = doc.resolve(target.from);
    const from = start.parent.inlineContent ? start.pos : Selection.findFrom(start, 1, true)?.from;
    if (from !== undefined && from < target.to) return { ...target, from, node: false };
  }

  function show() {
    button.hidden = !positioned || scrolling || !(view.hasFocus() || document.activeElement === button || menu);
  }

  function place() {
    frame = 0;
    const pending = openOnFrame;
    openOnFrame = false;
    const target = range();
    positioned = undefined;
    if (target && (view.hasFocus() || document.activeElement === button)) {
      // Only a selection change needs line geometry. The button follows the page horizontally in CSS.
      try {
        const { top, bottom } = view.coordsAtPos(target.from, 1);
        if (bottom > top) {
          button.style.top = `${window.scrollY + (top + bottom) / 2}px`;
          positioned = { from: target.from, doc: view.state.doc };
        }
      } catch { /* A node view can hide or replace the selected source. */ }
    }
    show();
    if (pending && target && !button.hidden) open(target);
  }

  function schedule() {
    frame ||= requestAnimationFrame(place);
  }

  function open(target: AnnotationTarget) {
    const doc = view.state.doc;
    const popup = new Popup('md-annotation-menu', 'menu', 'Annotation actions', {
      onClose: () => {
        menu = undefined;
        button.setAttribute('aria-expanded', 'false');
        button.removeAttribute('aria-controls');
        show();
      },
    });
    menu = popup;
    popup.setItems(ACTIONS.map(({ title, icon, ...action }, index) => {
      const hint = String(index + 1);
      return {
        title, icon: icon(), hint, tip: `${title} (${hint})`,
        run: () => {
          popup.close();
          view.focus();
          if (doc === view.state.doc) run(action, target);
        },
      };
    }));
    popup.el.addEventListener('keydown', (event) => {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
          !/^[1-8]$/.test(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat) popup.pick(Number(event.key) - 1);
    });
    popup.place(button.getBoundingClientRect());
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-controls', popup.list.id);
    closeOnOutside(popup, button);
    popup.focus(dom);
  }

  function requestMenu() {
    if (menu) { menu.close(); view.focus(); return true; }
    const target = range();
    if (!target || scrolling) return false;
    if (positioned?.from === target.from && positioned.doc === view.state.doc && !button.hidden) open(target);
    else { openOnFrame = true; schedule(); }
    return true;
  }

  function dismiss() {
    if (!menu) return;
    const focused = menu.el.contains(document.activeElement);
    menu.close();
    if (focused) dom.focus({ preventScroll: true });
  }

  const selectionChanged = () => {
    dismiss();
    schedule();
  };
  const transaction = ({ transaction, appendedTransactions }: EditorEvents['transaction']) => {
    if (!transaction.docChanged && !appendedTransactions.some(tr => tr.docChanged)) return;
    positioned = undefined;
    dismiss();
    show();
  };

  editor.on('selectionUpdate', selectionChanged);
  editor.on('transaction', transaction);
  document.addEventListener('selectionchange', () => {
    if (!editor.isEditable && view.hasFocus()) selectionChanged();
  }, { signal });
  dom.addEventListener('focusin', () => positioned ? show() : schedule(), { signal });
  dom.addEventListener('focusout', () => queueMicrotask(show), { signal });
  button.addEventListener('focusout', () => queueMicrotask(show), { signal });
  button.addEventListener('mousedown', event => { if (event.button === 0) event.preventDefault(); });
  button.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  button.addEventListener('click', requestMenu);
  dom.addEventListener('keydown', event => {
    if (event.target !== dom || !view.hasFocus() || event.defaultPrevented || event.isComposing ||
        event.altKey || event.shiftKey || event.metaKey !== mac || event.ctrlKey === mac ||
        (event.code !== 'Period' && event.key !== '.')) return;
    if (event.repeat ? !range() || scrolling : !requestMenu()) return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true, signal });
  window.addEventListener('scroll', () => {
    if (scrolling) return;
    scrolling = true;
    dismiss();
    show();
  }, { passive: true, signal });
  window.addEventListener('scrollend', () => {
    scrolling = false;
    show();
  }, { passive: true, signal });
  window.addEventListener('blur', () => {
    menu?.close();
    button.hidden = true;
  }, { signal });
  window.addEventListener('focus', show, { signal });
  schedule();

  return () => {
    listeners.abort();
    cancelAnimationFrame(frame);
    editor.off('selectionUpdate', selectionChanged);
    editor.off('transaction', transaction);
    menu?.close();
    button.remove();
  };
}
