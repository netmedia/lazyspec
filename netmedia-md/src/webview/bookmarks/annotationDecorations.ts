// Display annotation targets and the gutter widget through ProseMirror's decoration layer.
import type { Editor } from '@tiptap/core';
import { skipTrailingNodeMeta } from '@tiptap/extensions';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { AnnotationType, BookmarkAnchor } from '../../protocol';
import { annotationRange, blockAt, type BlockIndex } from './anchors';
import { suggestionCard, type SuggestionCardActions } from './suggestionCard';

export const annotationColors: Record<AnnotationType, string> = {
  bookmark: '--vscode-focusBorder', comment: '--vscode-charts-yellow', todo: '--vscode-charts-orange',
  bug: '--vscode-charts-red', question: '--vscode-descriptionForeground',
  draft: '--vscode-charts-purple', check: '--vscode-charts-blue', note: '--vscode-descriptionForeground', suggestion: '--vscode-charts-green',
};

type Range = { from: number; to: number; node: boolean };
const key = new PluginKey<DecorationSet>('mdAnnotations');

function targetDecoration(range: Range, type: AnnotationType, active: boolean) {
  const shape = range.node ? 'md-annotation-element' : 'md-annotation-range';
  const attrs = { class: shape + (type === 'suggestion' ? ' md-suggestion-original' : '') + (active ? ' md-annotation-active' : ''), style: `--annotation-color:var(${annotationColors[type]},var(--accent))` };
  return range.node ? Decoration.node(range.from, range.to, attrs) : Decoration.inline(range.from, range.to, attrs);
}

export function annotationDecorations(editor: Editor, gutter: HTMLElement, actions?: SuggestionCardActions) {
  editor.registerPlugin(new Plugin({
    key,
    state: {
      init: () => DecorationSet.empty,
      apply: (tr, previous) => tr.getMeta(key) ?? (tr.docChanged ? previous.map(tr.mapping, tr.doc) : previous),
    },
    props: { decorations: state => key.getState(state) },
  }));
  let targets = new Map<string, { range: Range; type: AnnotationType; mark: boolean }>();
  let base = DecorationSet.empty;
  let doc = editor.state.doc;
  let active: string | undefined;
  let live = false;
  const cards = new Map<string, { anchor: BookmarkAnchor; version: number }>();
  let version = 0;
  function paint() {
    if (editor.isDestroyed || doc !== editor.state.doc) return;
    const target = active ? targets.get(active) : undefined;
    const marks = target?.mark ? base.add(doc, [targetDecoration(target.range, target.type, true)]) : base;
    editor.view.dispatch(editor.state.tr.setMeta(key, marks).setMeta(skipTrailingNodeMeta, true).setMeta('addToHistory', false));
  }
  return {
    set(anchors: readonly BookmarkAnchor[], index: BlockIndex | undefined, editing: boolean) {
      doc = editor.state.doc;
      const decorations: Decoration[] = [];
      targets = new Map();
      const seen = new Set<string>();
      for (const anchor of anchors) {
        const range = index && annotationRange(anchor, index);
        if (!range || range.from >= range.to || range.from < 0 || range.to > doc.content.size) continue;
        const type = anchor.type ?? 'bookmark';
        const current = anchor.suggestion?.current;
        const mark = !current || current.from < current.to;
        targets.set(anchor.id, { range, type, mark });
        if (mark) decorations.push(targetDecoration(range, type, false));
        if (actions && index && anchor.suggestion) {
          const block = blockAt(index.blocks, Math.max(range.from, range.to - 1));
          if (!block) continue;
          seen.add(anchor.id);
          const old = cards.get(anchor.id), previous = old?.anchor.suggestion;
          const { author, stale, proposed } = anchor.suggestion;
          const same = previous && previous.author === author && previous.stale === stale && previous.proposed === proposed &&
            old?.anchor.name === anchor.name && old?.anchor.note === anchor.note;
          const key = same ? old.version : ++version;
          cards.set(anchor.id, { anchor, version: key });
          decorations.push(Decoration.widget(block.pos + block.node.nodeSize, () => suggestionCard(anchor, actions), {
            key: 'suggestion-' + key, side: -1, stopEvent: () => true, ignoreSelection: true,
          }));
        }
      }
      for (const id of cards.keys()) if (!seen.has(id)) cards.delete(id);
      if (!anchors.length && !editing && !live) return;
      live = Boolean(anchors.length || editing);
      // One out-of-flow widget after the last block preserves every document sibling and its margins.
      if (live) decorations.push(Decoration.widget(doc.content.size, () => gutter, {
        key: 'annotation-gutter', side: 1, stopEvent: () => true, ignoreSelection: true,
      }));
      base = DecorationSet.create(doc, decorations);
      paint();
    },
    range(id: string) { return targets.get(id)?.range; },
    emphasize(id?: string) {
      if (id === active) return;
      active = id;
      paint();
    },
    dispose() { if (!editor.isDestroyed) editor.unregisterPlugin(key); },
  };
}
