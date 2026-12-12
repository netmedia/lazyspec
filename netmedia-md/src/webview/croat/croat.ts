// Croatian proofreading on request (croat, on-device): the selection, the block at the caret or the page → host → croat.
// Nothing modal: while it runs the range gets a soft "checking" tint and typing goes on; the answer is mapped through the
// edits made meanwhile and lands INLINE as a review (track-change style suggestions in the same finding system as live
// mode, store.ts / live.ts), with the review bar. Running, showing and dismissing never touch the document; only Accept
// does, one transaction each. Also the host status (available, live) for the bubble button, the ⋯ entries and live mode.
import type { Editor } from '@tiptap/core';
import { DecorationSet } from '@tiptap/pm/view';
import { proofreadCroatian } from './transport';
import { svg } from '../menus/popup';
import type { PopItem } from '../menus/popup';
import { toast } from '../toast';
import { rangeFindings, stillValid } from './findings';
import { resetCroat, setLive } from './live';
import { beginCheck, finishCheck, ignored, runMapping } from './store';
import { textMap } from './textMap';
import { CROAT_MAX_BYTES } from '../../protocol';

let available = false;
let pending: { id: number; cancel: () => void } | undefined;

/** Host says whether croat is enabled and installed (the bubble shows Proofread only then) and whether live mode is on. */
export function setCroatStatus(v: boolean, liveMode: boolean) {
  available = v;
  if (!v) { pending?.cancel(); pending = undefined; resetCroat(); }
  setLive(v && liveMode);
}

export const croatAvailable = () => available;

/** The range to proofread: the page, the selection, or the textblock around the caret. */
function targetRange(editor: Editor, scope: 'selection' | 'page'): { from: number; to: number } {
  if (scope === 'page') return { from: 0, to: editor.state.doc.content.size };
  const { from, to, empty, $from } = editor.state.selection;
  return empty ? { from: $from.start(), to: $from.end() } : { from, to };
}

/** The spell-check icon of the bubble button and the menu entries. */
export const proofIcon = () => svg('M4 15l3.5-9 3.5 9', 'M5.3 12h4.4', 'M12.5 16.5l3 3 5-6.5');

/** The "⋯" menu entries (none unless croat is available). */
export function croatItems(editor: Editor, close: () => void): PopItem[] {
  return available
    ? [
      { title: 'Proofread Croatian', icon: proofIcon(), desc: 'Selection, on this Mac', run: () => { close(); runCroat(editor, 'selection'); } },
      { title: 'Proofread Croatian Page', icon: proofIcon(), desc: 'Whole page, on this Mac', run: () => { close(); runCroat(editor, 'page'); } },
    ]
    : [];
}

export function runCroat(editor: Editor, scope: 'selection' | 'page' = 'selection'): void {
  if (!available) return;
  const { from, to } = targetRange(editor, scope);
  const view = editor.view;
  const doc = editor.state.doc;
  const map = textMap(doc, from, to);
  if (!map.text.replace(/[\n￼]|kod/g, '').trim()) return toast('Nothing to proofread here');
  if (new TextEncoder().encode(map.text).length > CROAT_MAX_BYTES) return toast(scope === 'page' ? 'The page is too long for one pass. Select a part.' : 'Too much text for one pass. Select less.', 3000);

  pending?.cancel(); // a newer request replaces the one running
  const id = beginCheck(view, from, to);
  const { reply, cancel } = proofreadCroatian(map.text);
  pending = { id, cancel };
  if (!editor.state.selection.empty) editor.commands.setTextSelection(editor.state.selection.to); // the bubble steps aside

  void reply.then((r) => {
    if (pending?.id === id) pending = undefined;
    const mapping = runMapping(view.state, id);
    if (!mapping || view.isDestroyed) return; // replaced by a newer request, or croat went away
    if (r.cancelled) return finishCheck(view, id);
    if (r.error || !r.result) { finishCheck(view, id); return toast(r.error ?? 'Croatian proofreading failed', 3500); }
    const found = rangeFindings(doc, map, r.result, ignored, id);
    if (!found.length) { finishCheck(view, id); return toast('No suggestions: looks like standard Croatian'); }
    const now = stillValid(view.state.doc, DecorationSet.create(doc, found).map(mapping, view.state.doc).find());
    if (!now.length) { finishCheck(view, id); return toast('The text changed. Run the proofreading again.', 3000); }
    finishCheck(view, id, now);
  });
}
