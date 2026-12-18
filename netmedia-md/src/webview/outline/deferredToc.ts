// Populate authored TOC link targets after paint while keeping the native editable text in place.
import { DOMSerializer, type Mark, type Node } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { scheduleWork } from '../deferredWork';

interface BuildState { opening: boolean; candidates: WeakSet<Mark> }
const key = new PluginKey<BuildState>('deferredToc');

/** The paragraph view knows its document position before ProseMirror creates its child marks. */
export function registerTocLabel(node: Node, view: EditorView, pos: () => number | undefined): void {
  if (node.childCount !== 1 || !node.firstChild?.isText || !node.firstChild.marks.length) return;
  const state = key.getState(view.state);
  if (!state?.opening) return;
  const link = node.firstChild.marks.find(mark => mark.type.name === 'link');
  if (!link) return;
  const from = pos();
  if (from === undefined) return;
  const parent = view.state.doc.resolve(from);
  for (let depth = parent.depth; depth; depth--) {
    if (parent.node(depth).type.name === 'managedToc') {
      state.candidates.add(link);
      return;
    }
  }
}

export function deferredToc(): Plugin<BuildState> {
  const waiting = new Map<HTMLElement, () => void>();
  let cancel: (() => void) | undefined;

  function* populate() {
    for (const apply of waiting.values()) { apply(); yield; }
    cancel = undefined;
  }

  return new Plugin<BuildState>({
    key,
    state: {
      init: () => ({ opening: true, candidates: new WeakSet() }),
      apply(tr, previous) {
        if (!tr.docChanged) return previous;
        const opening = !!(tr.getMeta('preventUpdate') || tr.getMeta('appendedTransaction')?.getMeta('preventUpdate'));
        return { opening, candidates: previous.candidates };
      },
    },
    props: {
      markViews: {
        link(mark, view, inline) {
          const render = () => DOMSerializer.renderSpec(view.dom.ownerDocument, mark.type.spec.toDOM!(mark, inline));
          if (!key.getState(view.state)?.candidates.delete(mark)) return render();

          // The same anchor and text nodes host the selection, clipboard, and IME before and after paint.
          const dom = view.dom.ownerDocument.createElement('a');
          dom.className = 'md-toc-pending';
          const written = new Set<string>(['class']);
          const apply = () => {
            if (!waiting.delete(dom)) return;
            dom.classList.remove('md-toc-pending');
            if (!dom.className) dom.removeAttribute('class');
            // Resolve the original schema's attributes, including its link policy and reference handling.
            for (const { name, value } of render().dom.attributes) {
              written.add(name);
              dom.setAttribute(name, value);
            }
          };
          waiting.set(dom, apply);
          cancel ??= scheduleWork(populate(), 'toc');
          return {
            dom, contentDOM: dom,
            ignoreMutation: mutation => mutation.type === 'attributes' && mutation.target === dom &&
              mutation.attributeName !== null && written.has(mutation.attributeName),
            destroy: () => { waiting.delete(dom); },
          };
        },
      },
    },
    view(view) {
      // Mouse, touch, focus, and synthetic clicks can reach an entry before its background turn.
      const activate = (target: EventTarget | null) => {
        const node = target instanceof Element ? target : target instanceof globalThis.Node ? target.parentElement : null;
        const anchor = node?.closest<HTMLElement>('a.md-toc-pending');
        if (anchor) waiting.get(anchor)?.();
      };
      const target = (event: Event) => activate(event.target);
      const events = ['pointerover', 'pointerdown', 'focusin', 'click'] as const;
      for (const event of events) view.dom.addEventListener(event, target, true);
      return {
        update(current, previous) {
          if (!waiting.size || current.state.selection.eq(previous.selection)) return;
          const { $head } = current.state.selection;
          if ($head.parent.type.name === 'paragraph') {
            const paragraph = current.nodeDOM($head.before());
            if (paragraph instanceof Element) activate(paragraph.querySelector('.md-toc-pending'));
          }
        },
        destroy() {
          for (const event of events) view.dom.removeEventListener(event, target, true);
          cancel?.();
          waiting.clear();
        },
      };
    },
  });
}
