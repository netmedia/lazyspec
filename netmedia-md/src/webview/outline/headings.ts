// Heading model shared by the outline, "/toc" and in-doc anchor links: collect headings with GitHub slugs, jump to one.
import type { Node } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { slugs } from '../../shared/slug';
import { revealDetailsAt } from '../markdown/nodes/details';
import { rememberReadingJump } from '../reading/anchors';

export interface Heading { level: number; text: string; slug: string; pos: number }

/** Non-empty headings in document order, slugs deduped the GitHub way. */
export function collectHeadings(doc: Node): Heading[] {
  const found: Omit<Heading, 'slug'>[] = [];
  doc.descendants((n, pos) => {
    if (n.type.name === 'managedToc') return false;
    if (n.type.name === 'heading' && n.textContent.trim()) found.push({ level: n.attrs.level as number, text: n.textContent.trim(), pos });
    return !n.isTextblock;
  });
  const s = slugs(found.map((h) => h.text));
  return found.map((h, i) => ({ ...h, slug: s[i] }));
}

/** Scroll the heading into view and put the caret at its start. Selection only: never changes the document. */
export function goToHeading(view: EditorView, h: Heading) {
  rememberReadingJump(view);
  revealDetailsAt(view, h.pos + 1);
  const dom = view.nodeDOM(h.pos);
  if (view.editable) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(h.pos + 1))));
  view.dom.focus({ preventScroll: true });
  if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
