// Populate syntax decorations in idle slices. The complete, editable code is present from the host transaction.
import type { ElementContent, Root } from 'hast';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';

interface Grammar {
  registered(language: string): boolean;
  highlight(language: string, value: string): Root;
  highlightAuto(value: string): Root;
}
interface Fence { node: PMNode; pos: number }
interface Highlights { set: DecorationSet; pending: Fence[]; finished: Fence[] }
const key = new PluginKey<Highlights>('syntaxHighlighting');

function fences(doc: PMNode) {
  const result: Fence[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'codeBlock' && node.content.size && String(node.attrs.language).trim().toLowerCase() !== 'mermaid') {
      result.push({ node, pos });
    }
    return !node.isTextblock;
  });
  return result;
}

function highlight({ node, pos }: Fence, grammar: Grammar, into: Decoration[]) {
  const language = node.attrs.language;
  const tree = typeof language === 'string' && grammar.registered(language)
    ? grammar.highlight(language, node.textContent) : grammar.highlightAuto(node.textContent);
  let at = pos + 1;
  function visit(child: ElementContent, classes: string) {
    if (child.type === 'text') {
      const end = at + child.value.length;
      if (classes && end > at) into.push(Decoration.inline(at, end, { class: classes }, { owner: node }));
      at = end;
    } else if (child.type === 'element') {
      const names = child.properties.className;
      const nested = Array.isArray(names) ? [classes, ...names].filter(Boolean).join(' ') : classes;
      child.children.forEach(c => visit(c, nested));
    }
  }
  for (const child of tree.children) if (child.type === 'element' || child.type === 'text') visit(child, '');
}

export function syntaxHighlighting(grammar: Grammar): Plugin {
  // Keep the positions of finished fences, including fences without any coloured spans.
  // Remapping an intact fence costs no tokenization or DOM work on an unrelated edit.
  return new Plugin<Highlights>({
    key,
    state: {
      init: (_, { doc }) => ({ set: DecorationSet.empty, pending: fences(doc), finished: [] }),
      apply(tr, previous) {
        const batch: { count: number; decorations: Decoration[] } | undefined = tr.getMeta(key);
        if (batch) return {
          set: previous.set.add(tr.doc, batch.decorations), pending: previous.pending.slice(batch.count),
          finished: previous.finished.concat(previous.pending.slice(0, batch.count)),
        };
        if (!tr.docChanged) return previous;
        let set = previous.set.map(tr.mapping, tr.doc);
        const finished: Fence[] = [];
        for (const fence of previous.finished) {
          const pos = tr.mapping.map(fence.pos, 1);
          if (tr.doc.nodeAt(pos) === fence.node) finished.push({ node: fence.node, pos });
          else {
            const from = tr.mapping.map(fence.pos + 1, -1), to = tr.mapping.map(fence.pos + fence.node.nodeSize - 1, 1);
            // Decorations that survived a split, join or replacement no longer describe the changed code.
            if (from <= to) set = set.remove(set.find(from, to, spec => spec.owner === fence.node));
          }
        }
        const ready = new Set(finished.map(f => f.pos));
        return { set, finished, pending: fences(tr.doc).filter(f => !ready.has(f.pos)) };
      },
    },
    props: { decorations: state => key.getState(state)?.set },
    view(view: EditorView) {
      let cancel: (() => void) | undefined;
      function fill() {
        cancel = undefined;
        if (view.isDestroyed) return;
        const pending = key.getState(view.state)?.pending;
        if (!pending?.length) return;
        const decorations: Decoration[] = [];
        let count = 0;
        const until = performance.now() + 4;
        do { highlight(pending[count++], grammar, decorations); } while (count < pending.length && performance.now() < until);
        view.dispatch(view.state.tr.setMeta(key, { count, decorations }).setMeta('addToHistory', false));
      }
      function schedule() {
        if (cancel || !key.getState(view.state)?.pending.length) return;
        if (typeof requestIdleCallback === 'function') {
          const id = requestIdleCallback(fill, { timeout: 500 });
          cancel = () => window.cancelIdleCallback?.(id);
        } else {
          const id = setTimeout(fill, 16);
          cancel = () => clearTimeout(id);
        }
      }
      schedule();
      return { update: schedule, destroy: () => cancel?.() };
    },
  });
}
