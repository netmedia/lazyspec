// The small menu on a document edit mark itself: click or right-click the coloured text to recolour or remove it, plus the
// Added / Deleted shortcuts for a selection. After a plain click the caret stays in the text and typing closes the menu.
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import { keymapShortcut } from '../shortcuts';
import { changeEditRun, editRunAt, oppositeEdit, toggleEditMark, type EditRun } from './editMarks';
import { I } from './icons';
import { Popup, closeOnOutside } from './popup';

export const ADDED_KEY = 'Mod+Shift+A', DELETED_KEY = 'Mod+Shift+D';
const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

let closeMenu: (() => void) | undefined;
let shown: EditRun | undefined;

function openMenu(editor: Editor, run: EditRun, anchor: DOMRect, focus: boolean) {
  closeMenu?.();
  const { view } = editor;
  const other = oppositeEdit(run.name);
  const pop = new Popup('md-edit-menu', 'menu', 'Edit mark', { onClose: () => {
    window.removeEventListener('scroll', dismiss);
    view.dom.removeEventListener('keydown', typed, true);
    closeMenu = shown = undefined;
  } });
  const dismiss = () => pop.close();
  const typed = (event: KeyboardEvent) => {
    if (MODIFIER_KEYS.has(event.key)) return;
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); }
    dismiss();
  };
  const act = (next?: EditRun['name']) => () => { dismiss(); changeEditRun(editor, run, next); };
  pop.setItems([
    { title: other === 'docAdded' ? 'Change to added' : 'Change to deleted', icon: I.editMark(), run: act(other) },
    { title: 'Remove mark', icon: I.removeMark(), run: act() },
  ]);
  pop.place(anchor);
  closeOnOutside(pop);
  window.addEventListener('scroll', dismiss, { passive: true });
  view.dom.addEventListener('keydown', typed, true);
  closeMenu = dismiss;
  shown = run;
  if (focus) pop.focus(view.dom);
}

/** The run under the pointer and the line of it that was hit. */
function hit(editor: Editor, event: MouseEvent): { run: EditRun; rect: DOMRect } | undefined {
  const mark = event.target instanceof Element ? event.target.closest<HTMLElement>('.md-edit') : null;
  if (!editor.isEditable || !mark || !editor.view.dom.contains(mark)) return;
  const run = editRunAt(editor.state, editor.view.posAtDOM(mark, 0));
  if (!run) return;
  const line = Array.from(mark.getClientRects()).find(rect => event.clientY >= rect.top && event.clientY <= rect.bottom);
  return { run, rect: new DOMRect(event.clientX, line?.top ?? event.clientY, 0, line?.height ?? 0) };
}

function openAtCaret(editor: Editor): boolean {
  const { selection } = editor.state;
  const run = editor.isEditable && selection.empty ? editRunAt(editor.state, selection.head) : undefined;
  if (!run) return false;
  const { left, top, bottom } = editor.view.coordsAtPos(selection.head);
  openMenu(editor, run, new DOMRect(left, top, 0, bottom - top), true);
  return true;
}

export const EditMarkMenu = Extension.create({
  name: 'editMarkMenu',
  priority: 202, // before the table right-click menu and its Shift-F10
  addKeyboardShortcuts() {
    const mark = (name: EditRun['name']) => () => !this.editor.state.selection.empty && toggleEditMark(this.editor, name);
    return {
      [keymapShortcut(ADDED_KEY)]: mark('docAdded'),
      [keymapShortcut(DELETED_KEY)]: mark('docDeleted'),
      'Shift-F10': () => openAtCaret(this.editor),
      ContextMenu: () => openAtCaret(this.editor),
    };
  },
  onTransaction({ transaction }) {
    if (!shown) return;
    const { from, to } = transaction.selection;
    if (transaction.docChanged || from !== to || from < shown.from || from > shown.to) closeMenu?.();
  },
  onDestroy() { closeMenu?.(); },
  addProseMirrorPlugins() {
    const editor = this.editor;
    let hadSelection = false;
    return [new Plugin({
      props: {
        handleDOMEvents: {
          mousedown(view) { hadSelection = !view.state.selection.empty; return false; },
          click(view, event) {
            if (event.button !== 0 || event.detail > 1 || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return false;
            const native = view.dom.ownerDocument.getSelection();
            if (!view.state.selection.empty || (native && !native.isCollapsed)) return false;
            const found = hit(editor, event);
            if (found) openMenu(editor, found.run, found.rect, false);
            return false;
          },
          contextmenu(view, event) {
            // A selection keeps the ordinary menu with Copy; the toolbar icon marks and clears selections.
            if (hadSelection) return false;
            const found = hit(editor, event);
            if (!found) return false;
            event.preventDefault();
            event.stopImmediatePropagation();
            // macOS selects the word under a right click; put the caret there instead.
            const at = view.posAtCoords({ left: event.clientX, top: event.clientY })?.pos ?? found.run.from;
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, Math.max(found.run.from, Math.min(at, found.run.to)))));
            openMenu(editor, found.run, found.rect, true);
            return true;
          },
        },
      },
    })];
  },
});
