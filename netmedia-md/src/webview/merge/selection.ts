// Relocate the visual selection through a disk merge without focusing or scrolling the editor.
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';

export function preserveMergeSelection(editor: Editor, update: () => void) {
  const { doc, selection } = editor.state;
  update();
  const next = editor.state.doc;
  if (!(selection instanceof TextSelection) || next === doc) return;
  const start = doc.content.findDiffStart(next.content), end = doc.content.findDiffEnd(next.content);
  if (start === null || !end) return;
  function relocate(pos: number) {
    if (pos <= start!) return pos;
    if (pos >= end!.a) return pos + end!.b - end!.a;
    const old = doc.resolve(pos);
    if (old.depth === 0) return Math.min(pos, next.content.size);
    const block = old.node(1), within = pos - old.before(1);
    let closest: number | undefined;
    next.forEach((node, at) => {
      if (node.eq(block) && (closest === undefined || Math.abs(at + within - pos) < Math.abs(closest - pos))) closest = at + within;
    });
    return closest ?? Math.min(pos, end!.b, next.content.size);
  }
  const anchor = next.resolve(relocate(selection.anchor)), head = next.resolve(relocate(selection.head));
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.between(anchor, head)).setMeta('addToHistory', false));
}
