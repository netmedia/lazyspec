// "Link to page" picker: the link box (linkPrompt.ts) over the workspace's markdown files (asked from the host) as a
// folder tree, filterable by typing; picking a page inserts `[title](href)`.
import type { Editor } from '@tiptap/core';
import type { PageRef } from '../../protocol';
import { openLinkPrompt } from './linkPrompt';

/** Page picker: Enter or a click inserts `[title](href)` at `at`. */
export function pickPage(editor: Editor, listPages: () => Promise<PageRef[]>, at: number) {
  return openLinkPrompt({
    anchorRect: editor.view.coordsAtPos(at),
    placeholder: 'Search pages…',
    label: 'Link to page',
    targets: listPages,
    pickFirst: true,
    restoreFocus: () => editor.view.focus(),
    done: (href, page) => {
      if (!href) return;
      editor.chain().focus().insertContentAt(at, { type: 'text', text: page?.title ?? href, marks: [{ type: 'link', attrs: { href } }] }).run();
    },
  });
}
