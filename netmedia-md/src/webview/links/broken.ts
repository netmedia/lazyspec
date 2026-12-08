// Broken local links get a wavy underline: the host says which relative link targets are missing files, and a decoration
// marks those link ranges. Display only: never writes the document (the check replies arrive as a metadata-only transaction).
import { Extension } from '@tiptap/core';
import type { Node } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { checkLinks } from '../bridge';

export const CHECK_DELAY = 800;
const TTL = 15000; // a cached answer is reused this long, so a file created meanwhile clears its mark soon
const MAX = 500;

const isLocal = (href: string) => !!href && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//') && !href.startsWith('#');

/** Every text range carrying a local link mark, with its href. */
export function localLinks(doc: Node): { from: number; to: number; href: string }[] {
  const out: { from: number; to: number; href: string }[] = [];
  doc.descendants((n, pos) => {
    if (!n.isText) return;
    const m = n.marks.find((x) => x.type.name === 'link');
    const href = m ? String(m.attrs.href ?? '') : '';
    if (m && isLocal(href)) out.push({ from: pos, to: pos + n.nodeSize, href });
  });
  return out;
}

const key = new PluginKey<Set<string>>('brokenLinks');

export const BrokenLinks = Extension.create({
  name: 'brokenLinks',
  addProseMirrorPlugins() {
    const seen = new Map<string, number>(); // href -> time of its last check
    return [
      new Plugin<Set<string>>({
        key,
        state: {
          init: () => new Set<string>(),
          apply: (tr, missing) => tr.getMeta(key) ?? missing,
        },
        props: {
          decorations(state) {
            const missing = key.getState(state)!;
            if (!missing.size) return DecorationSet.empty;
            const marks = localLinks(state.doc).filter((l) => missing.has(l.href));
            return DecorationSet.create(state.doc, marks.map((l) => Decoration.inline(l.from, l.to, { class: 'md-link-broken', title: 'File not found' })));
          },
        },
        view(view) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          let gone = false;
          const run = async () => {
            const now = Date.now();
            const hrefs = [...new Set(localLinks(view.state.doc).map((l) => l.href))].slice(0, MAX);
            const stale = hrefs.filter((h) => now - (seen.get(h) ?? 0) > TTL);
            if (!stale.length) return;
            const missing = new Set(await checkLinks(stale));
            if (gone) return;
            const t = Date.now();
            const next = new Set(key.getState(view.state)!);
            for (const h of stale) { seen.set(h, t); if (missing.has(h)) next.add(h); else next.delete(h); }
            view.dispatch(view.state.tr.setMeta(key, next).setMeta('addToHistory', false));
          };
          const schedule = (ms: number) => { clearTimeout(timer); timer = setTimeout(() => void run(), ms); };
          schedule(0);
          return {
            update: (v, prev) => { if (!v.state.doc.eq(prev.doc)) schedule(CHECK_DELAY); },
            destroy: () => { gone = true; clearTimeout(timer); },
          };
        },
      }),
    ];
  },
});
