// Link box suggestions (pure): what to offer for the text typed into the ⌘K / Edit / image-URL box.
//   "#…"          → this page's headings (href #slug)
//   "https:…" etc → nothing (the user is typing a URL)
//   anything else → project files ranked by match quality, then kind (markdown pages first, or images for an image box),
//                   then nearness to the document, then path.
import type { LinkTarget } from '../../protocol';
import { score } from './popup';

export type SuggestKind = LinkTarget['kind'] | 'heading';
export interface LinkSuggestion { label: string; detail: string; href: string; kind: SuggestKind; badges?: string[] }
export interface HeadingLike { text: string; slug: string; level: number }

const URLISH = /^([a-z][a-z0-9+.-]*:|\/\/)/i;
const distance = (href: string) => (href.match(/\.\.\//g)?.length ?? 0) * 2 + href.split('/').length - 1;

export function suggestLinks(query: string, targets: LinkTarget[], headings: HeadingLike[], prefer: 'page' | 'image' = 'page', limit = 8): LinkSuggestion[] {
  const q = query.trim();
  if (URLISH.test(q)) return [];
  if (q.startsWith('#')) {
    const hq = q.slice(1);
    return headings
      .map((h, i) => ({ h, i, s: hq ? Math.max(score(hq, h.text), h.slug.startsWith(hq.toLowerCase()) ? 3 : -1) : 0 }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s || a.i - b.i)
      .slice(0, limit)
      .map(({ h }) => ({ label: h.text, detail: `#${h.slug}`, href: `#${h.slug}`, kind: 'heading' as const }));
  }
  const order: Record<LinkTarget['kind'], number> = prefer === 'image' ? { image: 0, page: 1, file: 2 } : { page: 0, image: 1, file: 2 };
  const lq = q.toLowerCase();
  return targets
    .map((t) => {
      // a typed path ("docs/bil") matches the workspace path too
      const s = !q ? 0 : Math.max(score(q, t.title, t.detail), lq.includes('/') && t.detail.toLowerCase().includes(lq) ? 3 : -1);
      return { t, s };
    })
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || order[a.t.kind] - order[b.t.kind] || distance(a.t.href) - distance(b.t.href) || a.t.detail.localeCompare(b.t.detail))
    .slice(0, limit)
    .map(({ t }) => ({ label: t.title, detail: t.detail, href: t.href, kind: t.kind, ...(t.badges?.length ? { badges: t.badges } : {}) }));
}
