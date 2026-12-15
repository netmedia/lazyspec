// Paint viewport or caret focus on the rendered paragraph without an editor transaction on scroll.
import { Extension, type Editor } from '@tiptap/core';
import { registerTocLabel } from '../outline/deferredToc';
import { DOMSerializer } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';

const highlight = 'md-focus-paragraph';
const contentClasses = (classes: string | null) => classes?.split(/\s+/).filter(name => name && name !== highlight).join(' ') ?? '';

interface Paragraphs {
  enabled: boolean;
  nodes: WeakSet<HTMLElement>;
  viewport: HTMLElement | null | undefined; // undefined follows the caret; null clears the highlight.
  marked: HTMLElement | null;
}
const views = new WeakMap<Editor, Paragraphs>();

function paint(editor: Editor, state: Paragraphs) {
  let target = state.enabled ? state.viewport : null;
  if (target === undefined) {
    const s = editor.state.selection;
    const node = s instanceof TextSelection && s.empty && s.$head.parent.type.name === 'paragraph'
      ? editor.view.nodeDOM(s.$head.before()) : null;
    target = node instanceof HTMLElement ? node : null;
  }
  if (target === state.marked) return;
  state.marked?.classList.remove(highlight);
  target?.classList.add(highlight);
  state.marked = target;
}

export function paragraphFocusEnabled(editor: Editor): boolean {
  return views.get(editor)?.enabled ?? false;
}

export function setParagraphFocus(editor: Editor, enabled: boolean): void {
  const state = views.get(editor);
  if (!state || state.enabled === enabled) return;
  state.enabled = enabled;
  paint(editor, state);
}

export function viewportParagraph(editor: Editor): HTMLElement | null {
  return views.get(editor)?.viewport ?? null;
}

export function setViewportParagraph(editor: Editor, paragraph: HTMLElement | null | undefined): void {
  const state = views.get(editor);
  if (!state) return;
  const target = paragraph && !state.nodes.has(paragraph) ? null : paragraph;
  if (state.viewport === target) return;
  state.viewport = target;
  paint(editor, state);
}

export const ParagraphFocus = Extension.create({
  name: 'mdParagraphFocus',
  addProseMirrorPlugins() {
    const editor = this.editor;
    const state: Paragraphs = { enabled: true, nodes: new WeakSet(), viewport: null, marked: null };
    views.set(editor, state);
    return [new Plugin({
      props: {
        nodeViews: {
          paragraph(node, view, pos) {
            registerTocLabel(node, view, pos);
            const rendered = DOMSerializer.renderSpec(view.dom.ownerDocument, node.type.spec.toDOM!(node));
            const { dom } = rendered;
            state.nodes.add(dom);
            return {
              ...rendered,
              // The focus class is view-only. Text, children and selection mutations still reach the editor.
              ignoreMutation: mutation => mutation.target === dom && mutation.type === 'attributes' && mutation.attributeName === 'class'
                && contentClasses(mutation.oldValue) === contentClasses(dom.className),
              destroy() {
                state.nodes.delete(dom);
                if (state.viewport === dom) state.viewport = null;
                if (state.marked === dom) state.marked = null;
              },
            };
          },
        },
      },
      view: () => ({
        update: () => paint(editor, state),
      }),
    })];
  },
});
