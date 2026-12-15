// Copy-link button at the end of a heading, shown on hover / keyboard focus. Display only: the button is a widget
// decoration, never part of the document.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import type { Node } from '@tiptap/pm/model';
import { post } from '../bridge';
import { svg } from '../menus/popup';
import { toast } from '../toast';
import { localTextblockEdit, type TextblockEdit } from './headingEdits';
import { collectHeadings } from './headings';

const LINK_ICON = ['M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5', 'M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5'];

function button(view: EditorView, getPos: () => number | undefined): HTMLElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'md-hlink';
  b.contentEditable = 'false';
  b.setAttribute('aria-label', 'Copy link to this section');
  b.title = 'Copy link to this section';
  b.append(svg(...LINK_ICON));
  b.addEventListener('mousedown', (e) => e.preventDefault());
  b.addEventListener('click', (e) => {
    e.preventDefault();
    const at = getPos();
    if (at === undefined) return;
    const pos = view.state.doc.resolve(at).before();
    const heading = collectHeadings(view.state.doc).find(h => h.pos === pos);
    if (!heading) return;
    post({ type: 'copyHeadingLink', slug: heading.slug });
    toast('Link copied');
  });
  return b;
}

/** Copy buttons need only node boundaries on open. Resolve the current slug on click. */
export function headingDecorations(doc: Node): DecorationSet {
  const widgets: Decoration[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'managedToc') return false;
    if (node.type.name === 'heading' && node.textContent.trim()) {
      widgets.push(Decoration.widget(pos + node.nodeSize - 1, button, {
        side: 1, key: 'heading-link', stopEvent: () => true, ignoreSelection: true,
      }));
    }
    return !node.isTextblock;
  });
  return DecorationSet.create(doc, widgets);
}

// setContent can replace the whole document even when its visible diff is a single word.
// Mapping those steps would discard every widget outside the changed paragraph.
function mapsInsideBlock(tr: Transaction, edit: TextblockEdit): boolean {
  if (tr.mapping.maps.length !== 1) return false;
  let local = true;
  const start = edit.blockPos + 1, end = start + edit.before.content.size;
  tr.mapping.maps[0].forEach((from, to) => { if (from < start || to > end) local = false; });
  return local;
}

export const HeadingLink = Extension.create({
  name: 'headingLink',
  addProseMirrorPlugins() {
    return [new Plugin<DecorationSet>({
      key: new PluginKey('headingLink'),
      state: {
        init: (_, state) => headingDecorations(state.doc),
        apply(tr, previous) {
          if (!tr.docChanged) return previous;
          const edit = localTextblockEdit(tr.before, tr.doc);
          if (edit && mapsInsideBlock(tr, edit) && (edit.type !== 'heading' ||
            !!edit.before.textContent.trim() === !!edit.after.textContent.trim())) return previous.map(tr.mapping, tr.doc);
          return headingDecorations(tr.doc);
        },
      },
      props: { decorations(state) { return this.getState(state); } },
    })];
  },
});
