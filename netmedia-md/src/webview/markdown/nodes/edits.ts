// Document edit marks `<ins>…</ins>` / `<del>…</del>`: part of the text, unrelated to git changes (webview/changes).
// The parser keeps both tags as rawInline atoms. pairEdits turns correctly paired, attribute-free tags into marks after
// parsing and expandEdits turns the marks back into the same atoms before serializing, so spaces inside the tags survive
// and everything else (unpaired, nested, empty or attributed tags) stays verbatim.
import { Mark, mergeAttributes } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';

export const EDIT_MARKS = { docAdded: 'ins', docDeleted: 'del' } as const;
export type EditMark = keyof typeof EDIT_MARKS;
const isEdit = (type: string): type is EditMark => Object.hasOwn(EDIT_MARKS, type);

function editMark(name: EditMark, cls: string) {
  return Mark.create({
    name,
    inclusive: false, // typing next to a mark is ordinary text
    priority: 1100, // outside bold and links, so one edit is one coloured run
    excludes: Object.keys(EDIT_MARKS).join(' '),
    // Only our own HTML: a pasted <del> from elsewhere is still ~~strikethrough~~.
    parseHTML: () => [{ tag: `${EDIT_MARKS[name]}[data-md-edit]`, priority: 60 }],
    renderHTML: ({ HTMLAttributes }) => [EDIT_MARKS[name], mergeAttributes(HTMLAttributes, { class: `md-edit ${cls}`, 'data-md-edit': '' }), 0],
  });
}
export const DocAdded = editMark('docAdded', 'md-edit-added');
export const DocDeleted = editMark('docDeleted', 'md-edit-deleted');

const TAG = /^<(\/?)(ins|del)(\s[^<>]*)?\/?>$/i;

/** Index ranges of inline items enclosed by matching ins/del tags, whatever their attributes; unmatched tags are skipped. */
export function tagRanges(html: (string | undefined)[]): [number, number][] {
  const open: { name: string; at: number }[] = [];
  const ranges: [number, number][] = [];
  html.forEach((source, i) => {
    const tag = source === undefined ? null : TAG.exec(source);
    if (!tag) return;
    const name = tag[2].toLowerCase();
    if (!tag[1]) open.push({ name, at: i });
    else if (open.at(-1)?.name === name) ranges.push([open.pop()!.at, i]);
  });
  return ranges;
}

const rawHtml = (node: JSONContent) => node.type === 'rawInline' ? String(node.attrs?.html ?? '') : undefined;

export function pairEdits(node: JSONContent): JSONContent {
  if (!node.content) return node;
  const kids = node.content.map(pairEdits);
  const html = kids.map(rawHtml);
  const ranges = tagRanges(html);
  const tags = html.flatMap((source, i) => source !== undefined && TAG.test(source) ? [i] : []);
  const drop = new Set<number>();
  for (const [from, to] of ranges) {
    const type = html[from] === '<ins>' && html[to] === '</ins>' ? 'docAdded' : html[from] === '<del>' && html[to] === '</del>' ? 'docDeleted' : undefined;
    if (!type || to === from + 1 || tags.some(i => i > from && i < to) || ranges.some(([a, b]) => a < from && b > to)) continue;
    drop.add(from).add(to);
    for (let i = from + 1; i < to; i++) kids[i] = { ...kids[i], marks: [...(kids[i].marks ?? []), { type }] };
  }
  return { ...node, content: drop.size ? kids.filter((_, i) => !drop.has(i)) : kids };
}

const editOf = (node: JSONContent | undefined) => node?.marks?.map(mark => mark.type).find(isEdit);
const plain = (node: JSONContent): JSONContent => ({ ...node, marks: node.marks?.filter(mark => !isEdit(mark.type)) });

export function expandEdits(node: JSONContent): JSONContent {
  if (!node.content) return node;
  const kids = node.content.map(expandEdits);
  if (!kids.some(editOf)) return { ...node, content: kids };
  const out: JSONContent[] = [];
  for (let from = 0; from < kids.length;) {
    const type = editOf(kids[from]);
    if (!type) { out.push(kids[from++]); continue; }
    let end = from;
    while (end < kids.length && editOf(kids[end]) === type) end++;
    // A tag never opens or closes on the far side of a line break.
    let first = from, last = end;
    while (first < last && kids[first].type === 'hardBreak') first++;
    while (last > first && kids[last - 1].type === 'hardBreak') last--;
    const tag = (slash: string): JSONContent => ({ type: 'rawInline', attrs: { html: `<${slash}${EDIT_MARKS[type]}>` } });
    const run = kids.slice(from, end).map(plain);
    if (first < last) run.splice(first - from, last - first, tag(''), ...run.slice(first - from, last - from), tag('/'));
    out.push(...run);
    from = end;
  }
  return { ...node, content: out };
}
