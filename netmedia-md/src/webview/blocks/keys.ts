// Block keyboard: block shortcuts, block selection (Esc, ↑/↓, Shift+↑/↓) and "select first, then delete".
// Editor-only (needs a view): registered in main.ts, never in the shared schema list used by toMarkdown.
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { CellSelection } from '@tiptap/pm/tables';
import type { Block, Kind } from './blocks';
import { blockAt, deleteBlocks, duplicateBlock, isItem, isList, moveBlock, turnInto } from './blocks';
import { slashKey } from '../menus/slash';
import { findTable } from '../tables/ops';

/** Blocks you can't type into or merge with: Backspace selects them first. */
function isComplex(n: PMNode): boolean {
  const t = n.type.name;
  if (t === 'table' || t === 'horizontalRule' || t === 'codeBlock' || t === 'rawBlock') return true;
  if (t !== 'paragraph' || !n.childCount) return false;
  let img = false, other = false;
  n.forEach((c) => { if (c.type.name === 'image') img = true; else if (c.type.name !== 'hardBreak') other = true; });
  return img && !other;
}

/** A block NodeSelection (not an inline image). */
const blockSel = (s: EditorState) => (s.selection instanceof NodeSelection && s.selection.node.isBlock ? s.selection : null);

// ── multi-block range (Shift+↑/↓) ─────────────────────────────────────────
type Range = { anchor: number; head: number; from: number; to: number; sel: [number, number] };
const rangeKey = new PluginKey<Range | null>('blockRange');

/** Sibling blocks between two sibling block positions, as [from, to). */
function span(doc: PMNode, a: number, b: number) {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  return { from: lo, to: hi + doc.nodeAt(hi)!.nodeSize };
}

/** Previous/next block for ↑/↓ while a block is selected: sibling, else the parent's sibling; lists → their item. */
function neighbor(doc: PMNode, b: Block, dir: -1 | 1): Block | null {
  const $b = doc.resolve(b.pos);
  const idx = $b.index();
  if (idx + dir < 0 || idx + dir >= $b.parent.childCount) {
    if ($b.depth === 0) return null;
    // edge of a list: up goes to the enclosing item; otherwise continue after the enclosing block
    const up = blockAt(doc.resolve($b.before()));
    if (!up || up.pos === b.pos) return null;
    return dir < 0 && isItem(up.node) ? up : neighbor(doc, up, dir);
  }
  let pos = dir < 0 ? b.pos - $b.parent.child(idx - 1).nodeSize : b.pos + b.node.nodeSize;
  let node = doc.nodeAt(pos)!;
  while (isList(node) && node.childCount) {
    if (dir > 0) { pos += 1; node = node.firstChild!; }
    else { pos = pos + node.nodeSize - 1 - node.lastChild!.nodeSize; node = node.lastChild!; }
  }
  return { pos, node };
}

const kindKeys: [string, Kind][] = [['Mod-Alt-0', 'text'], ['Mod-Alt-1', 'h1'], ['Mod-Alt-2', 'h2'], ['Mod-Alt-3', 'h3'], ['Mod-Shift-7', 'ordered'], ['Mod-Shift-8', 'bullet'], ['Mod-Shift-9', 'task']];

export const BlockKeys = Extension.create({
  name: 'blockKeys',
  priority: 200, // before StarterKit / list / table keymaps

  addKeyboardShortcuts() {
    const e: Editor = this.editor;
    const slashOpen = () => !!slashKey.getState(e.state)?.active;
    const select = (pos: number) => { e.view.dispatch(e.state.tr.setSelection(NodeSelection.create(e.state.doc, pos)).scrollIntoView()); return true; };
    const range = () => {
      const r = rangeKey.getState(e.state);
      const { from, to } = e.state.selection;
      return r && r.sel[0] === from && r.sel[1] === to ? r : null;
    };

    /** Backspace/Delete on a selection of whole blocks; true when handled. */
    const removeSelected = () => {
      const r = range();
      if (r) return deleteBlocks(e, r.from, r.to);
      const s = e.state.selection;
      if (s instanceof CellSelection && s.isRowSelection() && s.isColSelection()) {
        const $t = s.$anchorCell;
        for (let d = $t.depth; d > 0; d--) if ($t.node(d).type.name === 'table') return deleteBlocks(e, $t.before(d), $t.after(d));
      }
      const n = blockSel(e.state);
      return n ? deleteBlocks(e, n.from, n.to) : false;
    };

    const backspace = () => {
      if (removeSelected()) return true;
      const s = e.state.selection;
      if (!s.empty || !(s instanceof TextSelection) || s.$from.parentOffset !== 0) return false;
      const $p = s.$from;
      const tb = $p.parent;
      const d = $p.depth;
      if (tb.type.name === 'heading') return e.commands.setParagraph();
      if (tb.type.name === 'codeBlock') return tb.content.size === 0 ? e.commands.setParagraph() : false;
      const container = d > 0 ? $p.node(d - 1) : null;
      const first = $p.index(d - 1) === 0;
      // table cell: only the empty table's first cell selects the table; never merge out of a cell
      if (container && (container.type.name === 'tableCell' || container.type.name === 'tableHeader')) {
        if (!first) return false;
        for (let k = d - 1; k > 0; k--) {
          const t = $p.node(k);
          if (t.type.name !== 'table') continue;
          if ($p.before(d) === $p.start(k) + 2 && !t.textContent.trim()) return select($p.before(k));
          return false;
        }
      }
      if (container && isItem(container) && first) return e.commands.liftListItem(container.type.name);
      if (container?.type.name === 'blockquote' && first) return e.commands.lift('blockquote');
      // previous sibling is a table / hr / code / raw / image → select it (Backspace again deletes it)
      const idx = $p.index(d - 1);
      if (idx > 0) {
        const prev = $p.node(d - 1).child(idx - 1);
        if (isComplex(prev)) return select($p.before(d) - prev.nodeSize);
      }
      return false;
    };

    const del = () => {
      if (removeSelected()) return true;
      const s = e.state.selection;
      if (!s.empty || !(s instanceof TextSelection) || s.$from.parentOffset !== s.$from.parent.content.size) return false;
      const $p = s.$from;
      const d = $p.depth;
      if (d < 1) return false;
      const parent = $p.node(d - 1);
      const idx = $p.index(d - 1);
      if (idx + 1 < parent.childCount && isComplex(parent.child(idx + 1))) return select($p.after(d));
      return false;
    };

    const arrow = (dir: -1 | 1) => () => {
      const n = blockSel(e.state);
      if (!n) return false;
      const nb = neighbor(e.state.doc, { pos: n.from, node: n.node }, dir);
      return nb ? select(nb.pos) : true;
    };

    const extend = (dir: -1 | 1) => () => {
      const r = range();
      const n = blockSel(e.state);
      if (!r && !n) return false;
      const anchor = r ? r.anchor : n!.from;
      const head = r ? r.head : n!.from;
      const $h = e.state.doc.resolve(head);
      const idx = $h.index();
      if (idx + dir < 0 || idx + dir >= $h.parent.childCount) return true;
      const next = dir < 0 ? head - $h.parent.child(idx - 1).nodeSize : head + e.state.doc.nodeAt(head)!.nodeSize;
      const { from, to } = span(e.state.doc, anchor, next);
      if (anchor === next) return select(anchor);
      const sel = TextSelection.between(e.state.doc.resolve(from), e.state.doc.resolve(to));
      const tr = e.state.tr.setSelection(sel);
      e.view.dispatch(tr.setMeta(rangeKey, { anchor, head: next, from, to, sel: [sel.from, sel.to] }).scrollIntoView());
      return true;
    };

    const keys: Record<string, () => boolean> = {
      Backspace: backspace,
      Delete: del,
      // Only in an empty table with the caret at a cell start; otherwise keep macOS "delete to line start".
      'Mod-Backspace': () => {
        const $p = e.state.selection.$from;
        if (!e.state.selection.empty || $p.parentOffset !== 0) return false;
        for (let d = $p.depth; d > 0; d--) if ($p.node(d).type.name === 'table') return $p.node(d).textContent === '' ? select($p.before(d)) : false;
        return false;
      },
      Escape: () => {
        if (slashOpen()) return false;
        const n = blockSel(e.state);
        if (n || range()) {
          // Esc again: back to editing at the block start
          e.view.dispatch(e.state.tr.setSelection(TextSelection.near(e.state.doc.resolve((n ? n.from : range()!.from) + 1))));
          return true;
        }
        const b = blockAt(e.state.selection.$from);
        return b ? select(b.pos) : false;
      },
      Enter: () => {
        const n = blockSel(e.state);
        if (!n) return false;
        e.view.dispatch(e.state.tr.setSelection(TextSelection.near(e.state.doc.resolve(n.from + 1))).scrollIntoView());
        return true;
      },
      ArrowUp: arrow(-1),
      ArrowDown: arrow(1),
      'Shift-ArrowUp': extend(-1),
      'Shift-ArrowDown': extend(1),
      'Mod-d': () => duplicateBlock(e),
      'Alt-Shift-ArrowUp': () => moveBlock(e, -1),
      'Alt-Shift-ArrowDown': () => moveBlock(e, 1),
      // When indentation cannot change, let Tab continue to the next control.
      Tab: () => !slashOpen() && !findTable(e.state) && (e.commands.sinkListItem('listItem') || e.commands.sinkListItem('taskItem')),
      'Shift-Tab': () => !findTable(e.state) && (e.commands.liftListItem('listItem') || e.commands.liftListItem('taskItem')),
    };
    for (const [k, kind] of kindKeys) keys[k] = () => turnInto(e, kind, true);
    return keys;
  },

  addProseMirrorPlugins() {
    return [
      new Plugin<Range | null>({
        key: rangeKey,
        state: {
          init: () => null,
          apply: (tr, prev) => {
            const m = tr.getMeta(rangeKey) as Range | undefined;
            if (m !== undefined) return m;
            return tr.docChanged || tr.selectionSet ? null : prev;
          },
        },
        props: {
          decorations(state) {
            const r = rangeKey.getState(state);
            if (!r || state.selection.from !== r.sel[0] || state.selection.to !== r.sel[1]) return null;
            const decos: Decoration[] = [];
            state.doc.nodesBetween(r.from, r.to, (node, pos) => {
              if (pos >= r.from && pos + node.nodeSize <= r.to) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'md-block-sel' }));
              return false;
            });
            return DecorationSet.create(state.doc, decos);
          },
          attributes: (state): Record<string, string> => (rangeKey.getState(state) ? { class: 'md-has-range' } : {}),
          // Typing while a block is selected starts a new block after it; the selected block is never replaced,
          // so an Esc-then-type habit can't wipe a paragraph, a nested list or a table.
          handleTextInput(view, _from, _to, text) {
            const n = blockSel(view.state);
            if (!n) return false;
            const { schema } = view.state;
            const para = schema.nodes.paragraph.create(null, schema.text(text));
            const node = isItem(n.node) ? n.node.type.create(n.node.type.name === 'taskItem' ? { checked: false } : null, para) : para;
            const tr = view.state.tr.insert(n.to, node);
            const caret = n.to + (isItem(n.node) ? 2 : 1) + text.length;
            view.dispatch(tr.setSelection(TextSelection.create(tr.doc, caret)).scrollIntoView());
            return true;
          },
        },
      }),
    ];
  },
});

