// Document edit marks: state and one-undo-step commands for a selection (block by block) and for the mark under the caret.
import type { Editor } from '@tiptap/core';
import { closeHistory } from '@tiptap/pm/history';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { EDIT_MARKS, tagRanges, type EditMark } from '../markdown/nodes/edits';

interface Piece { from: number; to: number; marked: boolean }

const BREAK = /^<br\s*\/?>$/i;
const TAG = /^<\/?(?:ins|del)\b/i;

/** Selected inline content that can carry a mark: no line breaks, literal ins/del tags, or text such tags already enclose. */
function pieces(state: EditorState, name: EditMark): Piece[] {
  const type = state.schema.marks[name];
  const out: Piece[] = [];
  for (const { $from, $to } of state.selection.ranges) {
    state.doc.nodesBetween($from.pos, $to.pos, (block, pos) => {
      if (!block.isTextblock) return true;
      if (!block.type.allowsMarkType(type)) return false;
      const html: (string | undefined)[] = [];
      block.forEach(node => html.push(node.type.name === 'rawInline' ? String(node.attrs.html) : undefined));
      const literal = tagRanges(html);
      block.forEach((node, offset, i) => {
        const at = pos + 1 + offset;
        const from = Math.max(at, $from.pos), to = Math.min(at + node.nodeSize, $to.pos);
        if (from >= to || node.type.name === 'hardBreak' || BREAK.test(html[i] ?? '') || TAG.test(html[i] ?? '')) return;
        if (literal.some(([a, b]) => a < i && i < b)) return;
        out.push({ from, to, marked: !!type.isInSet(node.marks) });
      });
      return false;
    });
  }
  return out;
}

const NAMES = Object.keys(EDIT_MARKS) as EditMark[];
export const oppositeEdit = (name: EditMark): EditMark => name === 'docAdded' ? 'docDeleted' : 'docAdded';

/** All of the selection that can be marked has this mark. */
export function editMarkActive(editor: Editor, name: EditMark): boolean {
  const found = pieces(editor.state, name);
  return found.length > 0 && found.every(piece => piece.marked);
}

/** Some of the selection has an edit mark. */
export const hasEditMark = (editor: Editor) => NAMES.some(name => pieces(editor.state, name).some(piece => piece.marked));

/** One click is one undo step, and typing straight after it is the next one. */
function step(editor: Editor, change: (tr: Transaction) => void): true {
  const { view } = editor;
  const tr = closeHistory(view.state.tr);
  change(tr);
  view.dispatch(tr);
  view.dispatch(closeHistory(view.state.tr));
  view.focus();
  return true;
}

/** Mark the whole selection, replacing the opposite mark. */
export function setEditMark(editor: Editor, name: EditMark): boolean {
  const found = pieces(editor.state, name);
  if (!editor.isEditable || !found.length) return false;
  return step(editor, tr => { for (const { from, to } of found) tr.addMark(from, to, editor.schema.marks[name].create()); });
}

/** Clear every edit mark in the selection, whether it covers all of it or a part; the text stays. */
export function removeEditMarks(editor: Editor): boolean {
  if (!editor.isEditable || !hasEditMark(editor)) return false;
  const { ranges } = editor.state.selection;
  return step(editor, tr => { for (const { $from, $to } of ranges) for (const name of NAMES) tr.removeMark($from.pos, $to.pos, editor.schema.marks[name]); });
}

/** The shortcut: mark the selection, or clear it when all of it has this mark already. */
export const toggleEditMark = (editor: Editor, name: EditMark): boolean =>
  editMarkActive(editor, name) ? removeEditMarks(editor) : setEditMark(editor, name);

export interface EditRun { name: EditMark; from: number; to: number }

/** The whole coloured run touching `pos`, across bold, links and code inside it. */
export function editRunAt(state: EditorState, pos: number): EditRun | undefined {
  const $pos = state.doc.resolve(pos);
  if (!$pos.parent.isTextblock) return;
  const runs: EditRun[] = [];
  $pos.parent.forEach((node, offset) => {
    const name = NAMES.find(type => node.marks.some(mark => mark.type.name === type));
    const from = $pos.start() + offset, to = from + node.nodeSize, last = runs.at(-1);
    if (!name) return;
    if (last?.name === name && last.to === from) last.to = to;
    else runs.push({ name, from, to });
  });
  // Between two marks the caret belongs to the one that starts there, as a click on its first letter does.
  return runs.find(run => run.from <= pos && pos < run.to) ?? runs.find(run => run.to === pos);
}

/** Recolour a run, or clear it when no mark is given. */
export function changeEditRun(editor: Editor, { from, to, name }: EditRun, next?: EditMark): boolean {
  if (!editor.isEditable) return false;
  const { marks } = editor.schema;
  return step(editor, tr => { if (next) tr.addMark(from, to, marks[next].create()); else tr.removeMark(from, to, marks[name]); });
}
