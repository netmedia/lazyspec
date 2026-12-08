// Pure text helpers for link cards: a page's first heading and first paragraph, and name-similarity suggestions.
// No vscode import, so the host and vitest share it.
import type { PageRef } from '../protocol';

/** First ATX heading outside frontmatter and fences. */
export function firstHeading(text: string): string | undefined {
  let fence = false;
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let i = 0;
  if (lines[0]?.trim() === '---') { const end = lines.indexOf('---', 1); i = end > 0 ? end + 1 : 0; }
  for (; i < lines.length; i++) {
    if (/^ {0,3}(```|~~~)/.test(lines[i])) { fence = !fence; continue; }
    const m = !fence && /^ {0,3}#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(lines[i]);
    if (m) return plain(m[1]);
  }
  return undefined;
}

/** First paragraph line of plain text (≤ 160 chars): skips frontmatter, headings, fences, tables, lists, quotes, HTML. */
export function firstSnippet(text: string): string | undefined {
  let fence = false;
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let i = 0;
  if (lines[0]?.trim() === '---') { const end = lines.indexOf('---', 1); i = end > 0 ? end + 1 : 0; }
  for (; i < lines.length; i++) {
    const l = lines[i].trim();
    if (/^(```|~~~)/.test(l)) { fence = !fence; continue; }
    if (fence || !l || /^(#|>|\||<|[-*+] |\d+[.)] |---|\*\*\*|___|\[[^\]]+\]:|!\[)/.test(l)) continue;
    const s = plain(l);
    if (s) return s.length > 160 ? `${s.slice(0, 159).trimEnd()}…` : s;
  }
  return undefined;
}

function plain(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1')
    .replace(/(\*\*|__|\*|_|~~|`)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const bigrams = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1); return m; };

/** Name similarity 0..1 (Dice coefficient on bigrams, with a boost when one name contains the other). */
export function similarity(a: string, b: string): number {
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bx = bigrams(x), by = bigrams(y);
  let hit = 0;
  for (const [k, n] of bx) hit += Math.min(n, by.get(k) ?? 0);
  const dice = (2 * hit) / Math.max(1, x.length - 1 + y.length - 1);
  return x.includes(y) || y.includes(x) ? Math.max(dice, 0.6) : dice;
}

/** Closest pages by name to the missing file, best first (≤ 3, similarity ≥ 0.3). */
export function suggest(missingName: string, pages: PageRef[]): PageRef[] {
  return pages
    .map((p) => ({ p, s: similarity(missingName, p.title) }))
    .filter((x) => x.s >= 0.3)
    .sort((a, b) => b.s - a.s || a.p.detail.localeCompare(b.p.detail))
    .slice(0, 3)
    .map((x) => x.p);
}

