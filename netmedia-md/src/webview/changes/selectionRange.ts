// Shared source-line targeting for blame and Claude references.
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { AllSelection, TextSelection } from '@tiptap/pm/state';
import type { Selection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { ghostMapping } from '../ghostMapping';
import { splitFrontmatter } from '../markdown/markdown';
import { blameBlocks, blockAt, type BlameBlock } from './blameBlocks';

export interface Projection { source: string; body: string; starts: number[] }
export interface SelectionTarget extends BlameBlock { selection: true }
const count = (text: string) => (text.match(/\n/g) ?? []).length;
const lineAt = (source: string, offset: number) => count(source.slice(0, offset)) + 1;

export const isTextRange = (selection: Selection) => !selection.empty &&
  (selection instanceof TextSelection || selection instanceof AllSelection || selection instanceof CellSelection);

export function sourceBlocks(editor: Editor, source: string, projection: Projection) {
  return blameBlocks(editor.state.doc, source, projection, text => editor.markdown!.instance.lexer(text));
}

/** A selection uses half-open PM positions and inclusive, one-based source lines. */
export function selectionTarget(doc: PMNode, selection: Selection, blocks: BlameBlock[], source: string, projection: Projection): SelectionTarget | undefined {
  if (!isTextRange(selection)) return;
  // CellSelection.from/to describe only the head cell. Its ranges cover all
  // selected cells, including empty ones. Use the actual first and last rows.
  if (selection instanceof CellSelection) {
    let from = selection.from, to = selection.to;
    for (const range of selection.ranges) {
      from = Math.min(from, range.$from.pos);
      to = Math.max(to, range.$to.pos);
    }
    const first = blockAt(blocks, from), last = blockAt(blocks, to - 1);
    if (!first || !last) return;
    return { from, to, anchor: to - 1, lines: { from: first.lines.from, to: last.lines.from }, selection: true };
  }
  const { from, to } = selection;
  let first: number | undefined, last: number | undefined;
  doc.nodesBetween(from, to, (node, pos) => {
    if (!node.isText) return;
    first ??= Math.max(from, pos);
    last = Math.min(to, pos + node.nodeSize);
  });
  if (first === undefined || last === undefined) return;
  const startBlock = blockAt(blocks, first), endBlock = blockAt(blocks, last - 1);
  if (!startBlock || !endBlock) return;
  const { frontmatter, body } = splitFrontmatter(source);
  const normalized = body.replace(/\r\n/g, '\n');
  let mapping: ReturnType<typeof ghostMapping> | undefined;
  // Resolve each endpoint independently; a link or escaped character elsewhere
  // in the selection should not invalidate its source line.
  let rows: string[] | undefined;
  function endpoint(pos: number, block: BlameBlock): number | undefined {
    if (block.lines.from === block.lines.to) return block.lines.from;
    if (normalized === projection.body) mapping ??= ghostMapping(doc, normalized, projection.starts, frontmatter.length, source.includes('\r\n'));
    const range = mapping?.sourceRange(pos, pos + 1);
    if (range) return lineAt(source, range.from);
    const resolved = doc.resolve(pos);
    if (!resolved.parent.isTextblock) return;
    const before = resolved.parent.textBetween(0, resolved.parentOffset, '\n', '\n');
    const text = resolved.parent.textBetween(0, resolved.parent.content.size, '\n', '\n');
    const index = count(before);
    rows ??= source.split(/\r?\n/);
    const raw = rows.slice(block.lines.from - 1, block.lines.to);
    // Code fences and the table's header separator are not selected text.
    const fenced = resolved.parent.type.name === 'codeBlock' && /^\s*(?:`{3,}|~{3,})/.test(raw[0]);
    if (fenced) return block.lines.from + 1 + index;
    if (doc.nodeAt(block.from)?.type.name === 'tableRow') return block.lines.from;
    if (count(text) + 1 === raw.length) return block.lines.from + index;
    // A list item's first paragraph can precede nested items. Only map it
    // when its own lines fit within the owning item.
    if (resolved.start() === block.anchor && resolved.parent.type.name === 'paragraph' &&
        doc.nodeAt(block.from)?.type.name.match(/^(?:listItem|taskItem)$/) && index < raw.length)
      return block.lines.from + index;
    return;
  }
  const start = endpoint(first, startBlock), end = endpoint(last - 1, endBlock);
  if (start === undefined || end === undefined || start > end) return;
  return { from, to, anchor: last, lines: { from: start, to: end }, selection: true };
}

/** Caret refers to its entire block, including syntax such as code fences. */
export function caretTarget(doc: PMNode, selection: Selection, blocks: BlameBlock[], projection: Projection): BlameBlock | undefined {
  const block = blockAt(blocks, selection.head) ?? blockAt(blocks, selection.from);
  if (block) return block;
  // Empty paragraphs and standalone atoms do not have a blame annotation.
  const index = doc.resolve(selection.from).index(0);
  const start = projection.starts[index];
  if (start === undefined) return;
  const prefix = count(splitFrontmatter(projection.source).frontmatter);
  const end = projection.starts[index + 1] ?? projection.body.length;
  const from = prefix + lineAt(projection.body, start);
  const to = from + count(projection.body.slice(start, end).trimEnd());
  return { from: selection.from, to: selection.to, anchor: selection.head, lines: { from, to } };
}
