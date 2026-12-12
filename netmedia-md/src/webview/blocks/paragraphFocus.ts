// Mark a paragraph at the viewport's reading position or the editing caret.
import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';

interface FocusState { enabled: boolean; viewportAt?: number | null }
const focus = new PluginKey<FocusState>('mdParagraphFocus');

export function paragraphFocusEnabled(editor: Editor): boolean {
  return focus.getState(editor.state)?.enabled ?? false;
}

export function setParagraphFocus(editor: Editor, enabled: boolean): void {
  const state = focus.getState(editor.state);
  if (!state || state.enabled === enabled) return;
  editor.view.dispatch(editor.state.tr.setMeta(focus, { ...state, enabled }).setMeta('addToHistory', false));
}

export function viewportParagraph(editor: Editor): Node | null {
  const pos = focus.getState(editor.state)?.viewportAt;
  return typeof pos === 'number' ? editor.view.nodeDOM(pos) : null;
}

export function setViewportParagraph(editor: Editor, paragraph: HTMLElement | null | undefined): void {
  const state = focus.getState(editor.state);
  if (!state) return;
  const resolved = paragraph && editor.state.doc.resolve(editor.view.posAtDOM(paragraph, 0));
  const viewportAt = resolved && resolved.parent.type.name === 'paragraph' ? resolved.before() : paragraph === undefined ? undefined : null;
  if (state.viewportAt === viewportAt) return;
  editor.view.dispatch(editor.state.tr.setMeta(focus, { ...state, viewportAt }).setMeta('addToHistory', false));
}

export const ParagraphFocus = Extension.create({
  name: 'mdParagraphFocus',
  addProseMirrorPlugins() {
    return [new Plugin<FocusState>({
      key: focus,
      state: {
        init: () => ({ enabled: true, viewportAt: null }),
        apply: (tr, old) => {
          const next = tr.getMeta(focus) as FocusState | undefined;
          if (next) return next;
          if (!tr.docChanged || typeof old.viewportAt !== 'number') return old;
          const mapped = tr.mapping.mapResult(old.viewportAt);
          return { ...old, viewportAt: mapped.deleted ? null : mapped.pos };
        },
      },
      props: {
        decorations(state) {
          const setting = focus.getState(state);
          if (!setting?.enabled || setting.viewportAt === null) return null;
          const { selection } = state;
          const caret = selection instanceof TextSelection && selection.empty && selection.$head.parent.type.name === 'paragraph'
            ? selection.$head.before() : undefined;
          const pos = setting.viewportAt ?? caret;
          if (pos === undefined) return null;
          const paragraph = state.doc.nodeAt(pos);
          return paragraph?.type.name === 'paragraph'
            ? DecorationSet.create(state.doc, [Decoration.node(pos, pos + paragraph.nodeSize, { class: 'md-focus-paragraph' })])
            : null;
        },
      },
    })];
  },
});
