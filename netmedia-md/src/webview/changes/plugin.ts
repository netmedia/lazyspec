// ProseMirror-only display decorations and their revision-scoped state.
import { Extension, type Editor } from '@tiptap/core';
import { type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { codeInsertMark, historyWidget, inContainer, movedGhost, removedBlock, removedImage, removedWord } from './widgets';
import type { Change } from './types';

export const changesKey = new PluginKey<DecorationSet>('mdChanges');
type ChangeRange = Readonly<Pick<Change, 'from' | 'to' | 'kind' | 'detail'>>;
const rangesKey = new PluginKey<readonly ChangeRange[]>('mdChangeRanges');

/** Current display ranges, including changes with no inline decoration. */
export function displayedChangeRanges(state: EditorState): readonly ChangeRange[] | undefined {
  return rangesKey.getState(state);
}

function branchWidget(node: HTMLElement, origin: Change['origin']): HTMLElement {
  if (origin === 'branch') node.classList.add('md-change-branch');
  return node;
}

export function changeDecorations(doc: PMNode, changes: Change[], currentBody = ''): DecorationSet {
  const decorations: Decoration[] = [];
  for (const change of changes) {
    const { from, to, kind, id } = change;
    const blockClass = change.origin === 'branch' ? 'md-change-block md-change-branch' : 'md-change-block';
    if (from < 0 || to > doc.content.size || from > to) continue;
    if (change.detail === 'property') continue;
    if (from === to && kind === 'removed' && change.removedMarkdown !== undefined) {
      const resolved = doc.resolve(from);
      const anchor = resolved.parent.type.name === 'tableRow' ? resolved.before(resolved.depth) : from;
      const parent = doc.resolve(anchor).parent;
      decorations.push(historyWidget(anchor, () => inContainer(branchWidget(removedBlock(doc.type.schema, change, currentBody), change.origin), parent)));
    } else {
      const node = doc.nodeAt(from);
      if (node && !node.isText && from + node.nodeSize === to) {
        decorations.push(Decoration.node(from, to, { class: blockClass, 'data-kind': kind }));
      } else {
        doc.nodesBetween(from, to, (node, pos, parent) => {
          if (parent === doc) decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: blockClass, 'data-kind': kind }));
          return false;
        });
      }
      for (const range of change.inserted) {
        if (range.from >= range.to || range.from < 0 || range.to > doc.content.size) continue;
        const classes = [change.detail === 'link' ? 'md-change-link' : 'md-change-inserted'];
        if (change.detail === 'code') classes.push('md-change-code-inserted');
        if ((range.origin ?? change.origin) === 'branch') classes.push('md-change-branch');
        decorations.push(Decoration.inline(range.from, range.to, { class: classes.join(' '), 'data-change-id': String(id) }));
      }
      if (change.detail === 'image' && change.previousValue !== undefined)
        decorations.push(historyWidget(from, () => branchWidget(removedImage(doc.type.schema, change), change.origin)));
      // Code history and its '+' glyph precede the caret, in that order,
      // so the caret at a changed line's start is drawn on the current line.
      for (const word of change.removed) {
        if (word.at >= 0 && word.at <= doc.content.size)
          decorations.push(historyWidget(word.at, () => {
            const mark = removedWord(word.text, change.detail === 'code', id);
            mark.dataset.changeId = String(id);
            return branchWidget(mark, word.origin ?? change.origin);
          }, change.detail === 'code' ? -2 : -1));
      }
      if (change.detail === 'code') for (const range of change.inserted)
        decorations.push(historyWidget(range.from, () => branchWidget(codeInsertMark(), range.origin ?? change.origin)));
    }
    if (change.movedFrom !== undefined && change.movedFrom >= 0 && change.movedFrom <= doc.content.size)
      decorations.push(historyWidget(change.movedFrom, () => branchWidget(movedGhost(doc.resolve(change.movedFrom!).parent), change.origin)));
  }
  return DecorationSet.create(doc, decorations);
}

export function showChanges(editor: Editor, changes: Change[], _current: number | undefined, _select: (id: number) => void, currentBody = ''): void {
  const set = changes.length ? changeDecorations(editor.state.doc, changes, currentBody) : DecorationSet.empty;
  const ranges = changes.map(({ from, to, kind, detail }): ChangeRange => ({ from, to, kind, detail }));
  editor.view.dispatch(editor.state.tr.setMeta(changesKey, set).setMeta(rangesKey, ranges).setMeta('addToHistory', false));
}

export const TrackChanges = Extension.create({
  name: 'mdChanges',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: changesKey,
      state: {
        init: () => DecorationSet.empty,
        apply: (tr, previous) => tr.getMeta(changesKey) ?? (tr.docChanged ? previous.map(tr.mapping, tr.doc) : previous),
      },
      props: { decorations: state => changesKey.getState(state) },
    }), new Plugin<readonly ChangeRange[]>({
      key: rangesKey,
      state: {
        init: () => [],
        apply: (tr, previous) => tr.getMeta(rangesKey) ?? (tr.docChanged ? previous.map(change => {
          if (change.from === change.to) {
            const at = tr.mapping.map(change.from);
            return { ...change, from: at, to: at };
          }
          const from = tr.mapping.map(change.from, 1);
          return { ...change, from, to: Math.max(from, tr.mapping.map(change.to, -1)) };
        }) : previous),
      },
    })];
  },
});
