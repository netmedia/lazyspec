// Populate syntax decorations in idle slices. The complete, editable code is present from the host transaction.
import type { ElementContent, Root } from 'hast';
import type { Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Mapping, type StepMap } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';

interface Grammar {
  registered(language: string): boolean;
  highlight(language: string, value: string): Root;
  highlightAuto(value: string): Root;
}
interface Fence { node: PMNode; pos: number }
interface Highlights { set: DecorationSet; pending: Fence[] }
const key = new PluginKey<Highlights>('syntaxHighlighting');

function isFence(node: PMNode): boolean {
  return node.type.name === 'codeBlock' && node.content.size > 0 && String(node.attrs.language).trim().toLowerCase() !== 'mermaid';
}

function collectFences(doc: PMNode, from: number, to: number, result: Map<number, Fence>) {
  const start = doc.resolve(from);
  if (start.parent.isTextblock && to <= start.end()) {
    if (isFence(start.parent)) result.set(start.before(), { node: start.parent, pos: start.before() });
    return;
  }
  doc.nodesBetween(from, to, (node, pos) => {
    if (isFence(node)) result.set(pos, { node, pos });
    return !node.isTextblock;
  });
}

function initialHighlights(doc: PMNode): Highlights {
  const fences = new Map<number, Fence>();
  collectFences(doc, 0, doc.content.size, fences);
  return { set: DecorationSet.empty, pending: [...fences.values()] };
}

/** Remove tokens owned by changed fences before mapping. A split or join can move them into a different block. */
function updateStep(previous: Highlights, before: PMNode, after: PMNode, step: StepMap): Highlights {
  const oldFences = new Map<number, Fence>(), newFences = new Map<number, Fence>();
  let mapped = false, replaced = false;
  step.forEach((from, to, newFrom, newTo) => {
    mapped = true;
    if (from === 0 && to === before.content.size && newFrom === 0 && newTo === after.content.size) {
      replaced = true;
    } else {
      collectFences(before, from, to, oldFences);
      collectFences(after, newFrom, newTo, newFences);
    }
  });
  if (replaced) return initialHighlights(after);
  if (!mapped) {
    // Attribute steps (including a fence language change) have an empty position map.
    const from = before.content.findDiffStart(after.content), end = before.content.findDiffEnd(after.content);
    if (from === null || !end) return previous;
    collectFences(before, from, end.a, oldFences);
    collectFences(after, from, end.b, newFences);
  }
  let set = previous.set;
  for (const { pos, node } of oldFences.values()) {
    set = set.remove(set.find(pos + 1, pos + node.nodeSize - 1));
  }
  set = set.map(new Mapping([step]), after);
  const pending = previous.pending.filter(fence => !oldFences.has(fence.pos))
    .map(fence => ({ node: fence.node, pos: step.map(fence.pos, 1) }));
  for (const fence of newFences.values()) pending.push(fence);
  if (newFences.size) pending.sort((a, b) => a.pos - b.pos);
  return { set, pending };
}

function highlight({ node, pos }: Fence, grammar: Grammar, into: Decoration[]) {
  const language = node.attrs.language;
  const tree = typeof language === 'string' && grammar.registered(language)
    ? grammar.highlight(language, node.textContent) : grammar.highlightAuto(node.textContent);
  let at = pos + 1;
  function visit(child: ElementContent, classes: string) {
    if (child.type === 'text') {
      const end = at + child.value.length;
      if (classes && end > at) into.push(Decoration.inline(at, end, { class: classes }));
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
  return new Plugin<Highlights>({
    key,
    state: {
      init: (_, { doc }) => initialHighlights(doc),
      apply(tr, previous) {
        const batch: { count: number; decorations: Decoration[] } | undefined = tr.getMeta(key);
        if (batch) return {
          set: previous.set.add(tr.doc, batch.decorations), pending: previous.pending.slice(batch.count),
        };
        let next = previous;
        tr.mapping.maps.forEach((step, i) => { next = updateStep(next, tr.docs[i], tr.docs[i + 1] ?? tr.doc, step); });
        return next;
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
