// Block model shared by the block handle, the bubble "Turn into" and the block shortcuts.
// A "block" is a top-level node, or the innermost list/task item around a position.
import type { ShortcutChord } from '../shortcuts';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode, ResolvedPos } from '@tiptap/pm/model';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import type { Selection, Transaction } from '@tiptap/pm/state';

export type Block = { pos: number; node: PMNode };

const ITEMS = new Set(['listItem', 'taskItem']);
const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);
export const isList = (n: PMNode) => LISTS.has(n.type.name);
export const isItem = (n: PMNode) => ITEMS.has(n.type.name);

/** Block around a resolved position: innermost list item, else the top-level node. */
export function blockAt($pos: ResolvedPos): Block | null {
  for (let d = $pos.depth; d >= 1; d--) if (isItem($pos.node(d))) return { pos: $pos.before(d), node: $pos.node(d) };
  if ($pos.depth >= 1) return { pos: $pos.before(1), node: $pos.node(1) };
  const after = $pos.nodeAfter;
  return after ? { pos: $pos.pos, node: after } : null;
}

/** Block of the current selection (a selected block node is its own block). */
function selectedBlock(editor: Editor): Block | null {
  const sel = editor.state.selection;
  if (sel instanceof NodeSelection && sel.node.isBlock && (isItem(sel.node) || sel.$from.depth === 0)) return { pos: sel.from, node: sel.node };
  return blockAt(sel.$from);
}

// ── Turn into ────────────────────────────────────────────────────────────
export type Kind = 'text' | 'h1' | 'h2' | 'h3' | 'bullet' | 'ordered' | 'task' | 'quote' | 'code';
export const TURN_INTO: { kind: Kind; title: string; shortcut?: ShortcutChord }[] = [
  { kind: 'text', title: 'Text', shortcut: 'Mod+Alt+0' },
  { kind: 'h1', title: 'Heading 1', shortcut: 'Mod+Alt+1' },
  { kind: 'h2', title: 'Heading 2', shortcut: 'Mod+Alt+2' },
  { kind: 'h3', title: 'Heading 3', shortcut: 'Mod+Alt+3' },
  { kind: 'bullet', title: 'Bulleted list', shortcut: 'Mod+Shift+8' },
  { kind: 'ordered', title: 'Numbered list', shortcut: 'Mod+Shift+7' },
  { kind: 'task', title: 'To-do list', shortcut: 'Mod+Shift+9' },
  { kind: 'quote', title: 'Quote' },
  { kind: 'code', title: 'Code' },
];
const LIST_OF: Partial<Record<Kind, string>> = { bullet: 'bulletList', ordered: 'orderedList', task: 'taskList' };

/** What kind of block the selection is in (innermost wins). */
export function currentKind(editor: Editor): Kind {
  const $from = editor.state.selection.$from;
  for (let d = $from.depth; d >= 1; d--) {
    const n = $from.node(d);
    const t = n.type.name;
    if (t === 'heading') return n.attrs.level === 1 ? 'h1' : n.attrs.level === 2 ? 'h2' : 'h3';
    if (t === 'codeBlock') return 'code';
    if (t === 'bulletList') return 'bullet';
    if (t === 'orderedList') return 'ordered';
    if (t === 'taskList') return 'task';
    if (t === 'blockquote') return 'quote';
  }
  return 'text';
}
export function currentLabel(editor: Editor): string {
  const $from = editor.state.selection.$from;
  const h = $from.parent.type.name === 'heading' ? Number($from.parent.attrs.level) : 0;
  if (h > 3) return `Heading ${h}`;
  return TURN_INTO.find((t) => t.kind === currentKind(editor))!.title.replace(/ list$/, '');
}

/** Convert the selection's block(s). `toggle`: turning a block into its own kind reverts it to text (shortcuts). */
export function turnInto(editor: Editor, kind: Kind, toggle = false): boolean {
  const cur = currentKind(editor);
  if (cur === kind) return toggle && kind !== 'text' ? turnInto(editor, 'text') : true;
  const list = LIST_OF[kind];
  if (list) {
    // toggleList converts between list types, or wraps plain blocks; flatten headings/code first.
    const c = editor.chain().focus();
    if (cur === 'code' || cur.startsWith('h')) c.setParagraph();
    return c.toggleList(list, list === 'taskList' ? 'taskItem' : 'listItem').run();
  }
  // Unwrap list items and quotes so the block becomes a plain textblock again.
  for (let i = 0; i < 12; i++) {
    const k = currentKind(editor);
    if (k === 'bullet' || k === 'ordered') { if (!editor.commands.liftListItem('listItem')) break; }
    else if (k === 'task') { if (!editor.commands.liftListItem('taskItem')) break; }
    else if (k === 'quote' && kind !== 'quote') { if (!editor.commands.lift('blockquote')) break; }
    else break;
  }
  const c = editor.chain().focus();
  if (kind === 'text') return c.setParagraph().run();
  if (kind === 'code') return c.setCodeBlock().run();
  if (kind === 'quote') return c.setParagraph().setBlockquote().run();
  return c.setHeading({ level: Number(kind[1]) as 1 | 2 | 3 }).run();
}

// ── Block operations ────────────────────────────────────────────────────
/** Selection after the block moved to `newPos` in `tr.doc`: same caret offset, or the block itself. */
function follow(tr: Transaction, old: Selection, b: Block, newPos: number) {
  const sel = old instanceof NodeSelection && old.from === b.pos
    ? NodeSelection.create(tr.doc, newPos)
    : TextSelection.near(tr.doc.resolve(newPos + Math.max(0, Math.min(old.from - b.pos, b.node.nodeSize - 1))));
  return tr.setSelection(sel).scrollIntoView();
}

export function duplicateBlock(editor: Editor, b = selectedBlock(editor)): boolean {
  if (!b) return false;
  const at = b.pos + b.node.nodeSize;
  editor.view.dispatch(follow(editor.state.tr.insert(at, b.node), editor.state.selection, b, at));
  return true;
}

/** Swap the block with its previous/next sibling inside the same parent (list items stay in their list). */
export function moveBlock(editor: Editor, dir: -1 | 1, b = selectedBlock(editor)): boolean {
  if (!b) return false;
  const $b = editor.state.doc.resolve(b.pos);
  const idx = $b.index();
  const sib = idx + dir >= 0 && idx + dir < $b.parent.childCount ? $b.parent.child(idx + dir) : null;
  if (!sib) return true; // at the edge: swallow the key so the caret doesn't jump
  const target = dir < 0 ? b.pos - sib.nodeSize : b.pos + sib.nodeSize;
  const tr = editor.state.tr.delete(b.pos, b.pos + b.node.nodeSize).insert(target, b.node);
  editor.view.dispatch(follow(tr, editor.state.selection, b, target));
  return true;
}

export function deleteBlock(editor: Editor, b = selectedBlock(editor)): boolean {
  return b ? deleteBlocks(editor, b.pos, b.pos + b.node.nodeSize) : false;
}

/** Delete whole sibling blocks [from, to) in one undo step. Emptied lists go too; the doc never ends up empty.
 *  Caret: into an empty line that follows, else the end of the previous block. */
export function deleteBlocks(editor: Editor, from: number, to: number): boolean {
  const $f = editor.state.doc.resolve(from);
  if (from === $f.start() && to === $f.end() && $f.depth > 0 && isList($f.parent)) { from = $f.before(); to = $f.after(); }
  const tr = editor.state.tr.delete(from, to);
  if (tr.doc.content.size === 0) tr.insert(0, editor.state.schema.nodes.paragraph.create());
  const at = Math.min(from, tr.doc.content.size);
  const next = tr.doc.resolve(at).nodeAfter;
  const sel = next?.isTextblock && next.content.size === 0 ? TextSelection.create(tr.doc, at + 1) : TextSelection.near(tr.doc.resolve(at), -1);
  editor.view.dispatch(tr.setSelection(sel).scrollIntoView());
  editor.commands.focus();
  return true;
}

/** Insert an empty sibling (list item inside lists, else a paragraph) and put the caret in it. */
export function insertEmptyBlock(editor: Editor, b: Block, before = false): number {
  const { schema } = editor.state;
  const para = schema.nodes.paragraph.create();
  const node = isItem(b.node) ? b.node.type.create(b.node.type.name === 'taskItem' ? { checked: false } : null, para) : para;
  const at = before ? b.pos : b.pos + b.node.nodeSize;
  const tr = editor.state.tr.insert(at, node);
  const caret = at + (isItem(b.node) ? 2 : 1);
  tr.setSelection(TextSelection.create(tr.doc, caret));
  editor.view.dispatch(tr.scrollIntoView());
  return caret;
}
