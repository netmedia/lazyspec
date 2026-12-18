// Reuse the verified row positions of a canonical TOC during a burst of edits in one heading.
import type { Node } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { slugify } from '../../shared/slug';
import type { TextblockEdit } from './headingEdits';
import type { Heading } from './headings';

interface RowIndex { heading: number; labels: number[]; text: string; occupied: Set<string> }
const indexed = new WeakMap<Node, RowIndex>();

/** Called only after a normal refresh has verified or replaced every managed list. */
export function rememberTocRows(tr: Transaction, headingPos: number, headings: Heading[], ranges: { pos: number }[], toc: Node) {
  const index = headings.findIndex(h => h.pos === headingPos);
  if (index < 0) return;
  const edited = headings[index], base = slugify(edited.text);
  const occupied = new Set<string>();
  for (const other of headings) if (other !== edited) {
    occupied.add(slugify(other.text));
    occupied.add(other.slug);
  }
  // With collisions, renaming this heading can also change the slugs of later headings.
  if (base !== edited.slug || occupied.has(base)) return;
  let row = 0, offset: number | undefined;
  toc.descendants((node, at) => {
    if (node.type.name !== 'paragraph') return offset === undefined;
    if (row++ === index) offset = at + 2; // The TOC and its paragraph each contribute an opening token.
    return false;
  });
  if (offset === undefined) return;
  const labelOffset = offset;
  indexed.set(tr.doc, { heading: tr.mapping.map(headingPos), text: edited.text, occupied,
    labels: ranges.map(({ pos }) => tr.mapping.map(pos, -1) + labelOffset) });
}

/** Update only the text and mark of the affected link in each list. Structural and stale lists take the full path. */
export function patchTocRows(before: Node, after: EditorState, edit: TextblockEdit): Transaction | undefined {
  const previous = indexed.get(before);
  if (!previous || previous.heading !== edit.blockPos) return;
  const text = after.doc.nodeAt(edit.blockPos)?.textContent.trim();
  if (!text || previous.occupied.has(slugify(text))) return;
  const tr = after.tr;
  const labels = previous.labels.map(pos => pos > edit.blockPos ? pos + edit.delta : pos);
  if (text !== previous.text) {
    const link = after.schema.marks.link.create({ href: '#' + slugify(text) });
    const label = after.schema.text(text, [link]);
    for (let i = labels.length - 1; i >= 0; i--) {
      tr.replaceWith(labels[i], labels[i] + previous.text.length, label);
    }
  }
  indexed.set(tr.doc, { ...previous, text, heading: tr.mapping.map(edit.blockPos),
    labels: labels.map(pos => tr.mapping.map(pos, -1)) });
  return tr;
}
