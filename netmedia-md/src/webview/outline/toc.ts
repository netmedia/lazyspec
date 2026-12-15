// "/toc" creation and automatic refresh on visual heading changes.
import { Extension } from '@tiptap/core';
import type { Editor, JSONContent } from '@tiptap/core';
import type { Node, ResolvedPos } from '@tiptap/pm/model';
import { isHistoryTransaction } from '@tiptap/pm/history';
import { Plugin } from '@tiptap/pm/state';
import { deferredToc } from './deferredToc';
import { patchTocRows, rememberTocRows } from './tocEdits';
import { localTextblockEdit } from './headingEdits';
import { collectHeadings } from './headings';
import type { Heading } from './headings';

const item = (h: Heading): JSONContent => ({
  type: 'listItem',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: h.text, marks: [{ type: 'link', attrs: { href: `#${h.slug}` } }] }] }],
});

/** Nest by heading level: a deeper heading goes into the previous item's sublist; skipped levels nest one step only. */
export function tocList(headings: Heading[]): JSONContent | undefined {
  if (!headings.length) return undefined;
  const root: JSONContent = { type: 'bulletList', content: [] };
  const stack: { level: number; list: JSONContent }[] = [{ level: headings[0].level, list: root }];
  for (const h of headings) {
    while (stack.length > 1 && h.level < stack[stack.length - 1].level) stack.pop();
    const top = stack[stack.length - 1];
    if (h.level < top.level) top.level = h.level;
    if (h.level > top.level) {
      const parent = top.list.content![top.list.content!.length - 1];
      const tail = parent.content?.at(-1);
      const sub = tail?.type === 'bulletList' ? tail : { type: 'bulletList', content: [] };
      if (sub !== tail) parent.content?.push(sub);
      stack.push({ level: h.level, list: sub });
    }
    stack[stack.length - 1].list.content!.push(item(h));
  }
  return root;
}

/** True when every non-empty paragraph in the list is exactly one in-doc anchor link (and there is at least one). */
export function isTocList(list: Node): boolean {
  let links = 0, ok = true;
  list.descendants((n) => {
    if (n.type.name === 'listItem' || n.type.name === 'bulletList' || n.type.name === 'orderedList') return;
    if (n.type.name !== 'paragraph') { ok = false; return false; }
    if (!n.childCount) return false;
    const c = n.firstChild!;
    if (n.childCount === 1 && c.isText && c.marks.some((m) => m.type.name === 'link' && String(m.attrs.href).startsWith('#'))) links++;
    else ok = false;
    return false;
  });
  return ok && links > 0;
}

/** The outermost list around `$pos` when it is a table of contents. */
function tocAround($pos: ResolvedPos): { from: number; to: number } | undefined {
  for (let d = 1; d <= $pos.depth; d++) {
    if ($pos.node(d).type.name === 'managedToc') return { from: $pos.before(d), to: $pos.after(d) };
  }
  for (let d = 1; d <= $pos.depth; d++) {
    const n = $pos.node(d);
    if (/^(bulletList|orderedList)$/.test(n.type.name)) return isTocList(n) ? { from: $pos.before(d), to: $pos.after(d) } : undefined;
  }
  return undefined;
}

/** Insert a table of contents at `at`, or replace the one the caret is in. */
export function runToc(editor: Editor, at: number) {
  const list = tocList(collectHeadings(editor.state.doc));
  if (!list) return;
  const existing = tocAround(editor.state.doc.resolve(Math.min(at, editor.state.doc.content.size)));
  editor.chain().focus().insertContentAt(existing ?? at, { type: 'managedToc', content: [list] }).run();
}

export const AutoToc = Extension.create({
  name: 'autoToc',
  addProseMirrorPlugins() {
    return [deferredToc(), new Plugin({
      appendTransaction(transactions, before, after) {
        // Hydration preserves source bytes. Undo/redo already includes the original refresh.
        if (!transactions.some((tr) => tr.docChanged)
          || transactions.some((tr) => tr.getMeta('preventUpdate') || isHistoryTransaction(tr))) return;
        const edit = localTextblockEdit(before.doc, after.doc);
        if (edit) {
          if (edit.type !== 'heading') return;
          const patch = patchTocRows(before.doc, after, edit);
          if (patch) return patch.docChanged ? patch : undefined;
        }
        const ranges: { pos: number; node: Node }[] = [];
        after.doc.descendants((node, pos) => {
          if (node.type.name === 'managedToc') ranges.push({ pos, node });
          return !node.isTextblock && node.type.name !== 'managedToc';
        });
        if (!ranges.length) return;
        const headings = collectHeadings(after.doc), previous = collectHeadings(before.doc);
        if (headings.length === previous.length && headings.every((h, i) =>
          h.level === previous[i].level && h.text === previous[i].text)) return;

        const list = tocList(headings);
        const replacement = after.schema.nodes.managedToc.create(null, list ? after.schema.nodeFromJSON(list) : null);
        const tr = after.tr;
        for (let i = ranges.length - 1; i >= 0; i--) {
          const { pos, node } = ranges[i];
          if (!node.eq(replacement)) tr.replaceWith(pos, pos + node.nodeSize, replacement);
        }
        if (edit) rememberTocRows(tr, edit.blockPos, headings, ranges, replacement);
        // Appended to the heading edit so a single Undo restores the heading and its links.
        return tr.docChanged ? tr : undefined;
      },
    })];
  },
});
