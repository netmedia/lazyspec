// Copy-link button at the end of a heading, shown on hover / keyboard focus. Display only: the button is a widget
// decoration, never part of the document.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node } from '@tiptap/pm/model';
import { post } from '../bridge';
import { svg } from '../menus/popup';
import { toast } from '../toast';
import { collectHeadings } from './headings';

const LINK_ICON = ['M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5', 'M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5'];

function button(slug: string): HTMLElement {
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
    post({ type: 'copyHeadingLink', slug });
    toast('Link copied');
  });
  return b;
}

export function headingDecorations(doc: Node): DecorationSet {
  const decos = collectHeadings(doc).map((h) => {
    const node = doc.nodeAt(h.pos)!;
    return Decoration.widget(h.pos + node.nodeSize - 1, () => button(h.slug), { side: 1, key: `hl-${h.slug}`, stopEvent: () => true, ignoreSelection: true });
  });
  return DecorationSet.create(doc, decos);
}

export const HeadingLink = Extension.create({
  name: 'headingLink',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('headingLink'),
        state: {
          init: (_, s) => headingDecorations(s.doc),
          apply: (tr, old) => (tr.docChanged ? headingDecorations(tr.doc) : old),
        },
        props: { decorations(state) { return this.getState(state); } },
      }),
    ];
  },
});
