// Footnote text in a popover on hovering [^1] (or resting the caret in it). Display only: never writes the document.
import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import type { Node } from '@tiptap/pm/model';
import { el } from '../menus/popup';

const REF = /\[\^([^\]\s]+)\]/g;

/** Plain text of footnote `id`'s definition (a rawBlock starting `[^id]:`), ≤ 400 chars; undefined if absent. */
export function footnoteText(doc: Node, id: string): string | undefined {
  const head = `[^${id}]:`;
  let found: string | undefined;
  doc.descendants((n) => {
    if (found !== undefined) return false;
    if (n.type.name === 'rawBlock' && n.textContent.startsWith(head)) {
      const t = n.textContent.slice(head.length).replace(/!?\[((?:[^\[\]\\]|\\.)*)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
      found = t.length > 400 ? t.slice(0, 399).trimEnd() + '…' : t;
    }
    return false;
  });
  return found;
}

/** Footnote id of the `[^id]` reference covering `pos`, if any. */
export function refAt(doc: Node, pos: number): string | undefined {
  const $p = doc.resolve(pos);
  if (!$p.parent.isTextblock || $p.parent.type.spec.code) return undefined;
  let id: string | undefined;
  $p.parent.forEach((child, offset) => {
    const at = $p.parentOffset - offset;
    if (id || !child.text || at < 0 || at > child.nodeSize || child.marks.some((m) => m.type.spec.code)) return;
    for (const m of child.text.matchAll(REF)) {
      if (at >= m.index! && at <= m.index! + m[0].length) { id = m[1]; break; }
    }
  });
  return id;
}

export const FootnoteHover = Extension.create({
  name: 'footnoteHover',
  addProseMirrorPlugins() {
    let pop: HTMLElement | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const hide = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
      pop?.remove();
      pop = undefined;
    };
    const show = (view: EditorView, id: string, rect: DOMRect) => {
      hide();
      const text = footnoteText(view.state.doc, id);
      pop = el('div', 'md-pop md-fn-pop', text ?? 'Footnote not found');
      pop.setAttribute('role', 'tooltip');
      document.body.append(pop);
      const w = pop.offsetWidth, h = pop.offsetHeight;
      const left = Math.max(8, Math.min(rect.left, innerWidth - w - 8));
      const top = rect.bottom + 6 + h > innerHeight ? Math.max(8, rect.top - h - 6) : rect.bottom + 6;
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;
    };
    const schedule = (view: EditorView, id: string, rect: DOMRect, ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => show(view, id, rect), ms);
    };
    return [
      new Plugin({
        key: new PluginKey('footnoteHover'),
        props: {
          handleDOMEvents: {
            keydown(_view, e) {
              if (e.isComposing || e.key !== 'Escape' || (!pop && timer === undefined)) return false;
              hide();
              e.preventDefault();
              e.stopPropagation();
              return true;
            },
            blur() { hide(); return false; },
            mouseover(view, e) {
              const t = (e.target as HTMLElement).closest?.('.md-fnref') as HTMLElement | null;
              if (!t) return false;
              const hit = view.posAtCoords({ left: e.clientX, top: e.clientY });
              const id = hit && refAt(view.state.doc, hit.pos);
              if (id) schedule(view, id, t.getBoundingClientRect(), 300);
              return false;
            },
            mouseout(_v, e) {
              if ((e.target as HTMLElement).closest?.('.md-fnref')) hide();
              return false;
            },
            scroll() { hide(); return false; },
          },
        },
        view() {
          const scroll = () => hide();
          window.addEventListener('scroll', scroll, true);
          return {
            update(v, prev) {
              if (prev.selection.eq(v.state.selection) && prev.doc.eq(v.state.doc)) return;
              hide();
              const sel = v.state.selection;
              if (!sel.empty || !v.hasFocus()) return;
              const id = refAt(v.state.doc, sel.from);
              if (!id) return;
              const { left, top, bottom } = v.coordsAtPos(sel.from);
              schedule(v, id, new DOMRect(left, top, 0, bottom - top), 600);
            },
            destroy() { hide(); window.removeEventListener('scroll', scroll, true); },
          };
        },
      }),
    ];
  },
});
