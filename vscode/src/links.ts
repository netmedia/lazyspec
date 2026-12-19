// The Read panel's parts and where a link in one goes - without vscode, so the tests run it.

import * as path from 'path';

/** A part: a file, or a page made from several (md: its Markdown; file: its key, in the folder its links start from). */
/** A part of a Read tab. A page made here (md: a story's) can say which item each of its lines shows (refs: the
 *  0-based line on the page → the item at file:at and the line src it comes from, 1-based), and which item its
 *  heading opens (edit). */
export interface Part { file: string; heading: string; md?: string; src?: string; icon?: string; refs?: { line: number; file: string; at: number; src: number }[]; edit?: { file: string; at: number } }
export interface Tab { title: string; parts: Part[] }

/** A heading's anchor as GitHub and VS Code write it: lower case, punctuation out, each space a hyphen. */
export function slug(text: string): string {
  return text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').replace(/\s/g, '-');
}
/** Where a link in a part goes: the same page (an anchor), another part of the panel (its tab), a document of the
 *  project outside it, or the browser. */
export type LinkTarget =
  | { kind: 'external'; url: string }
  | { kind: 'part'; tab: number; file: string; anchor: string }
  | { kind: 'open'; file: string };
export function linkTarget(tabs: Tab[], from: string, href: string): LinkTarget {
  if (/^[a-z][a-z0-9+.-]+:/i.test(href)) { return { kind: 'external', url: href }; }
  const [p, ...rest] = href.split('#');
  const anchor = decodeURIComponent(rest.join('#'));
  const file = p ? path.resolve(path.dirname(from), decodeURIComponent(p)) : from;
  const same = (a: string) => path.resolve(a).toLowerCase() === file.toLowerCase();
  const tab = tabs.findIndex(t => t.parts.some(x => same(x.file)));
  if (tab >= 0) { return { kind: 'part', tab, file: tabs[tab].parts.find(x => same(x.file))!.file, anchor }; }
  // A folder (specs/, stories/): the tab whose parts are in it, at its first.
  const dir = file.replace(/[\\/]+$/, '').toLowerCase() + path.sep;
  const inDir = (a: string) => path.resolve(a).toLowerCase().startsWith(dir);
  const t2 = tabs.findIndex(t => t.parts.some(x => inDir(x.file)));
  if (t2 >= 0) { return { kind: 'part', tab: t2, file: tabs[t2].parts.find(x => inDir(x.file))!.file, anchor: '' }; }
  return { kind: 'open', file };
}

/** The heading a link's anchor names in a Markdown text ("#scenario-age-s-01-…" → "Scenario: AGE-S-01 …"), '' none. */
export function anchorHeading(text: string, anchor: string): string {
  const flat = (s: string) => s.replace(/-+/g, '-');
  for (const l of text.replace(/\r/g, '').split('\n')) {
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(l);
    if (m && flat(slug(m[1].replace(/[*_`]/g, ''))) === flat(anchor)) { return m[1]; }
  }
  return '';
}
