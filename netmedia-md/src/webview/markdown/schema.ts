// Shared Tiptap extension list: the editor and the headless toMarkdown() both build from here,
// so "editor save" and "toMarkdown" can never diverge.
import type { AnyExtension, Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import StarterKit from '@tiptap/starter-kit';
import { Code } from '@tiptap/extension-code';
import { Strike } from '@tiptap/extension-strike';
import { Markdown } from '@tiptap/markdown';
import { Table, TableKit } from '@tiptap/extension-table';
import { TaskItem } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { Alerts } from './decorations';
import { CodeBlock } from './nodes/code';
import { Details, DetailsContent, DetailsKeys, DetailsSummary } from './nodes/details';
import { ImageLinked } from './nodes/images';
import { LinkAll } from './nodes/links';
import { knownExternalSchemes, linkDestination } from '../../shared/linkDestination';
import { ManagedToc } from './nodes/managedToc';
import { MarkdownTaskList, OrderedListSplit } from './nodes/lists';
import { DocAdded, DocDeleted } from './nodes/edits';
import { RawBlock, RawHtml, RawInline } from './nodes/raw';
import { CommentDirective } from './nodes/directive';
import { keymapShortcut } from '../shortcuts';
import { colCount, findTable, insertRow, isPlainTable, rowCount, tableTransaction } from '../tables/ops';

/** Hints on the empty block holding the caret (display only). List / to-do / callout / cell
 *  variants are set in styles/blocks.css: the plugin hands us positions in a newer doc than editor.state. */
const placeholder = ({ node }: { node: { type: { name: string }; attrs: Record<string, unknown> } }) =>
  node.type.name === 'heading' ? `Heading ${node.attrs.level}` : node.type.name === 'paragraph' ? "Write, or press '/' for commands…" : node.type.name === 'detailsSummary' ? 'Toggle' : '';

function moveInTable(editor: Editor, direction: 1 | -1) {
  if (direction === 1 ? editor.commands.goToNextCell() : editor.commands.goToPreviousCell()) return true;
  const { state, view } = editor;
  const s = state.selection;
  const loc = findTable(state, s instanceof CellSelection ? s.$headCell.pos + 2 : s.head);
  if (!loc) return false;
  const { node, cell, pos } = loc;
  const rows = rowCount(node);
  if (direction === 1 && cell?.row === rows - 1 && cell.col === colCount(node) - 1 && isPlainTable(node)) {
    view.dispatch(tableTransaction(state, loc, insertRow(node, rows)).scrollIntoView());
    return true;
  }
  const outside = Selection.findFrom(state.doc.resolve(direction > 0 ? pos + node.nodeSize : pos), direction, true);
  if (!outside) return false;
  view.dispatch(state.tr.setSelection(outside).scrollIntoView());
  return true;
}

export function extensions(opts: { placeholder?: boolean } = {}): AnyExtension[] {
  return [
    StarterKit.configure({ codeBlock: false, code: false, strike: false, orderedList: false, dropcursor: { width: 2, color: false, class: 'md-dropcursor' }, heading: { levels: [1, 2, 3, 4, 5, 6] }, link: false }),
    OrderedListSplit,
    // markdown allows `code` inside **bold**/*italic*/~~strike~~; Tiptap's default code mark excludes all other marks
    Code.extend({
      excludes: '',
      addKeyboardShortcuts() {
        return { [keymapShortcut('Mod+E')]: () => (!this.editor.state.selection.empty || this.editor.isActive('code')) && this.editor.commands.toggleCode() };
      },
    }),
    Strike.extend({
      addKeyboardShortcuts() {
        return { [keymapShortcut('Mod+Shift+S')]: () => (!this.editor.state.selection.empty || this.editor.isActive('strike')) && this.editor.commands.toggleStrike() };
      },
    }),
    LinkAll.configure({
      openOnClick: false, autolink: false, protocols: [...knownExternalSchemes, 'file'],
      isAllowedUri: href => !href || !!linkDestination(href),
    }),
    CodeBlock,
    TableKit.configure({ table: false }),
    Table.extend({
      markdownTokenizer: {
        ...Table.config.markdownTokenizer!,
        start(src) {
          // The table hint inspects only the header and delimiter lines.
          const header = src.indexOf('\n');
          if (header < 0) return -1;
          const end = src.indexOf('\n', header + 1);
          const probe = Table.config.markdownTokenizer!.start;
          return typeof probe === 'function' ? probe(src.slice(0, end < 0 ? src.length : end)) : -1;
        },
      },
      addKeyboardShortcuts() {
        return {
          ...this.parent?.(),
          Tab: () => moveInTable(this.editor, 1),
          'Shift-Tab': () => moveInTable(this.editor, -1),
        };
      },
    }).configure({ resizable: false, allowTableNodeSelection: true }),
    MarkdownTaskList,
    TaskItem.configure({ nested: true }),
    ImageLinked.configure({ inline: true }),
    CommentDirective,
    RawBlock,
    RawHtml,
    RawInline,
    DocAdded,
    DocDeleted,
    ManagedToc,
    Details,
    DetailsSummary,
    DetailsContent,
    DetailsKeys,
    Alerts,
    Markdown,
    ...(opts.placeholder ? [Placeholder.configure({ placeholder, showOnlyCurrent: true, includeChildren: true })] : []),
  ];
}
