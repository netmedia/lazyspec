// Word View command and shortcut: copy the selected source lines through the host.
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { AllSelection, TextSelection, type Selection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { ghostSourceHash } from '../../shared/ghostSource';
import { copyClaudeReference, onHostMessage } from '../bridge';
import { splitFrontmatter } from '../markdown/markdown';
import { sourceProjection } from '../sync';
import { toast } from '../toast';
import { isMac, matchesShortcut } from '../shortcuts';
import { caretTarget, isTextRange, selectionTarget, sourceBlocks } from './selectionRange';

/** Reading Mode and a just-completed drag can leave the PM selection at the old caret. */
function liveSelection(editor: Editor): Selection {
  const { view, state } = editor;
  const native = view.dom.ownerDocument.getSelection();
  if (!native || native.isCollapsed || !native.rangeCount) return state.selection;
  const range = native.getRangeAt(0);
  const { dom } = view;
  // Only use a range in the Word View (including native Select All, which may
  // put the DOM endpoints outside the editor). Ignore other page controls.
  const startInside = dom.contains(range.startContainer);
  const endInside = dom.contains(range.endContainer);
  if ((!startInside && range.comparePoint(dom, 0) !== 0) ||
      (!endInside && range.comparePoint(dom, dom.childNodes.length) !== 0)) return state.selection;
  const { doc } = state;
  const from = startInside ? view.posAtDOM(range.startContainer, range.startOffset, 1) : 0;
  const to = endInside ? view.posAtDOM(range.endContainer, range.endOffset, -1) : doc.content.size;
  if (from < 0 || to > doc.content.size || from >= to) return state.selection;
  // ProseMirror highlights rectangular selections with decorations and may
  // expose only their head cell as the native range.
  if (editor.isEditable && state.selection instanceof CellSelection &&
      from >= state.selection.from && to <= state.selection.to) return state.selection;
  if (from === 0 && to === doc.content.size) return new AllSelection(doc);
  return TextSelection.between(doc.resolve(from), doc.resolve(to));
}

export function mountClaudeReference(editor: Editor) {
  let loaded: { source: string; doc: PMNode } | undefined;
  let changed = false;
  editor.on('transaction', ({ transaction }) => { if (transaction.docChanged) changed = true; });

  async function copy() {
    const projection = sourceProjection();
    const { doc } = editor.state;
    const selection = liveSelection(editor);
    // The serializer may normalize an untouched original group. Do not flush
    // on a read-only command unless the user has actually edited the document.
    const unchanged = !changed && loaded && doc.eq(loaded.doc) &&
      splitFrontmatter(loaded.source).frontmatter === splitFrontmatter(projection.source).frontmatter;
    const source = unchanged ? loaded!.source : projection.source;
    const blocks = sourceBlocks(editor, source, projection);
    const target = isTextRange(selection)
      ? selectionTarget(doc, selection, blocks, source, projection)
      : caretTarget(doc, selection, blocks, { ...projection, source });
    if (!target) { toast('This selection could not be matched to the Markdown source.'); return; }
    if (!unchanged) projection.flush();
    const reply = await copyClaudeReference(target.lines.from, target.lines.to, ghostSourceHash(source));
    toast(reply.message);
  }

  function key(event: KeyboardEvent) {
    const focused = editor.isFocused || (event.target instanceof Node && editor.view.dom.contains(event.target));
    if (!focused || !matchesShortcut(event, 'copyClaudeReference')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    void copy();
  }

  onHostMessage(message => {
    if (message.type === 'update') {
      // Sync applies the host update synchronously in the same message dispatch.
      queueMicrotask(() => {
        if (!editor.isDestroyed) { loaded = { source: message.markdown, doc: editor.state.doc }; changed = false; }
      });
    } else if (message.type === 'copyClaudeReference') {
      if (!editor.isDestroyed) void copy();
    } else if (message.type === 'testSelectText') {
      if (!editor.isDestroyed && Number.isSafeInteger(message.from) && Number.isSafeInteger(message.to) &&
          message.from >= 1 && message.to >= message.from && message.to <= editor.state.doc.content.size) {
        if (message.viaShortcut) editor.view.focus();
        editor.commands.setTextSelection({ from: message.from, to: message.to });
        if (message.viaShortcut) editor.view.dom.dispatchEvent(new KeyboardEvent('keydown',
          { key: 'k', code: 'KeyK', ...(isMac() ? { ctrlKey: true, metaKey: true } : { altKey: true }),
            bubbles: true, cancelable: true }));
      }
    }
  });
  document.addEventListener('keydown', key, true);
  editor.on('destroy', () => document.removeEventListener('keydown', key, true));
}
