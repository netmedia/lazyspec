// ProseMirror-only display decorations and their revision-scoped state.
import { Extension, type Editor } from '@tiptap/core';
import { type Mark, type Node as PMNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type DecorationAttrs } from '@tiptap/pm/view';
import { codeInsertMark, historyWidget, inContainer, movedGhost, removedBlock, removedImage, removedWord } from './widgets';
import { EDIT_MARKS } from '../markdown/nodes/edits';
import { markGitHistory } from './historyLabel';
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

/** Old text beside a document <ins>/<del> is not part of that mark; other formatting still applies to it. */
function outsideEdits(doc: PMNode, at: number): readonly Mark[] | undefined {
  const marks = doc.resolve(at).nodeBefore?.marks;
  return marks?.some(mark => mark.type.name in EDIT_MARKS) ? marks.filter(mark => !(mark.type.name in EDIT_MARKS)) : undefined;
}

/** The block that carries a change inside a line of text: the innermost text block, not its whole list. */
export function inlineOwner(doc: PMNode, change: Pick<Change, 'from' | 'detail'>): { pos: number; node: PMNode } | undefined {
  if (change.detail !== 'link' && change.detail !== 'image') return;
  const at = doc.resolve(change.from);
  return at.depth && at.parent.isTextblock ? { pos: at.before(), node: at.parent } : undefined;
}

/** The top-level block a Markdown-only edit sits at, or the last one at the end of the document. */
export function pointOwner(doc: PMNode, from: number): { pos: number; node: PMNode } | undefined {
  const at = doc.resolve(from), index = Math.min(at.index(0), doc.childCount - 1);
  return index < 0 ? undefined : { pos: at.posAtIndex(index, 0), node: doc.child(index) };
}

/** Block decoration. On a block with committed and working changes the classes join, so the working kind has its own attribute. */
function blockAttrs(change: Change, kind: Change['kind']): DecorationAttrs {
  const classes = ['md-change-block'];
  if (change.origin === 'branch') classes.push('md-change-branch');
  else if (!change.inserted.length && !change.removed.length && change.movedFrom === undefined) classes.push('md-change-bare');
  return { class: classes.join(' '), 'data-kind': kind, ...(change.origin === 'working' ? { 'data-working-kind': kind } : {}) };
}

export function changeDecorations(doc: PMNode, changes: Change[], currentBody = '', gitBase = true): DecorationSet {
  const decorations: Decoration[] = [];
  const history = (node: HTMLElement) => gitBase ? markGitHistory(node) : node;
  for (const change of changes) {
    const { from, to, kind, id } = change;
    if (from < 0 || to > doc.content.size || from > to) continue;
    if (change.detail === 'property') continue;
    if (from === to && kind === 'removed' && change.removedMarkdown !== undefined) {
      const resolved = doc.resolve(from);
      const anchor = resolved.parent.type.name === 'tableRow' ? resolved.before(resolved.depth) : from;
      const parent = doc.resolve(anchor).parent;
      decorations.push(historyWidget(anchor, () => inContainer(history(branchWidget(removedBlock(doc.type.schema, change, currentBody), change.origin)), parent)));
    } else {
      const node = doc.nodeAt(from);
      const decorate = (pos: number, size: number, as = kind) => decorations.push(Decoration.node(pos, pos + size, blockAttrs(change, as)));
      const owner = inlineOwner(doc, change);
      if (owner) decorate(owner.pos, owner.node.nodeSize);
      else if (from === to) {
        // A Markdown-only edit sits at a point: mark the one block there, never as a whole added or removed block.
        const point = pointOwner(doc, from);
        if (point) decorate(point.pos, point.node.nodeSize, 'changed');
      } else if (node && !node.isText && from + node.nodeSize === to) decorate(from, node.nodeSize);
      else {
        doc.nodesBetween(from, to, (node, pos, parent) => {
          if (parent === doc) decorate(pos, node.nodeSize);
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
        decorations.push(historyWidget(from, () => history(branchWidget(removedImage(doc.type.schema, change), change.origin))));
      // Code history and its '+' glyph precede the caret, in that order,
      // so the caret at a changed line's start is drawn on the current line.
      for (const word of change.removed) {
        if (word.at >= 0 && word.at <= doc.content.size)
          decorations.push(historyWidget(word.at, () => {
            const mark = removedWord(word.text, change.detail === 'code', id);
            mark.dataset.changeId = String(id);
            return history(branchWidget(mark, word.origin ?? change.origin));
          }, change.detail === 'code' ? -2 : -1, outsideEdits(doc, word.at)));
      }
      if (change.detail === 'code') for (const range of change.inserted)
        decorations.push(historyWidget(range.from, () => branchWidget(codeInsertMark(), range.origin ?? change.origin)));
    }
    if (change.movedFrom !== undefined && change.movedFrom >= 0 && change.movedFrom <= doc.content.size)
      decorations.push(historyWidget(change.movedFrom, () => history(branchWidget(movedGhost(doc.resolve(change.movedFrom!).parent), change.origin))));
  }
  return DecorationSet.create(doc, decorations);
}

export function showChanges(editor: Editor, changes: Change[], _current: number | undefined, _select: (id: number) => void, currentBody = '', gitBase = true): void {
  const set = changes.length ? changeDecorations(editor.state.doc, changes, currentBody, gitBase) : DecorationSet.empty;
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
