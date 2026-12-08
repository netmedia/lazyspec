// Pure (no vscode) reference extraction for image management: which files does a markdown text point at?
// Deliberately over-inclusive: a false "referenced" only keeps a file; a false "unreferenced" would trash it.
import { posix } from 'node:path';

type RefKind = 'image' | 'link' | 'def' | 'html' | 'embed' | 'wiki';
interface Ref { kind: RefKind; target: string }

/** Markdown backslash escapes in a destination: `a\(1\).png` → `a(1).png`. */
const unescapeMd = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, '$1');
const ENT: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const decodeEntities = (s: string) =>
  s.replace(/&(?:#(\d{1,7})|#[xX]([0-9A-Fa-f]{1,6})|([A-Za-z]+));/g, (m, d, h, n) => {
    if (d || h) { const c = parseInt(d ?? h, d ? 10 : 16); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; }
    return ENT[n.toLowerCase()] ?? m;
  });
const bare = (s: string) => s.replace(/^<|>$/g, '');

/** Every link/image target in `text`, as written (escapes and entities decoded), with its kind. */
export function imageRefs(text: string): Ref[] {
  const out: Ref[] = [];
  // `![alt](` openings: their `](` offsets mark inline images (links inside badges etc. still count as links)
  const imageAt = new Set<number>();
  for (const m of text.matchAll(/!\[(?:[^\[\]\\\n]|\\.|\[[^\[\]\n]*\])*\]\(/g)) imageAt.add(m.index! + m[0].length - 2);
  for (const m of text.matchAll(/\]\(\s*(<[^<>\n]*>|(?:[^\s()\\]|\\.)+(?:\((?:[^\s()\\]|\\.)*\)(?:[^\s()\\]|\\.)*)*)/g))
    out.push({ kind: imageAt.has(m.index!) ? 'image' : 'link', target: unescapeMd(bare(m[1])) });
  for (const m of text.matchAll(/^ {0,3}\[[^\]\n]+\]:[ \t]*(<[^<>\n]*>|\S+)/gm)) out.push({ kind: 'def', target: unescapeMd(bare(m[1])) });
  for (const m of text.matchAll(/<(?:img|source)\b[^>]*?\ssrc(?:set)?\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi))
    for (const part of decodeEntities(m[1] ?? m[2] ?? m[3]).split(',')) out.push({ kind: 'html', target: part.trim().split(/\s+/)[0] });
  // Obsidian: ![[x.png]] / ![[x.png|200]] (embed) and [[x.png]] (link); the target is a basename or a vault path
  for (const m of text.matchAll(/(!?)\[\[([^\]|#\n]+)/g)) out.push({ kind: m[1] ? 'embed' : 'wiki', target: m[2].trim() });
  return out.filter((r) => r.target);
}

/** Comparable key for a POSIX path: NFC (macOS may store č as NFD) and lower case (case-insensitive volumes). */
export const pathKey = (p: string) => p.normalize('NFC').toLowerCase();

/**
 * Absolute POSIX paths a reference may mean. `fileDir` = folder of the markdown file. A leading `/` is tried
 * as a filesystem path AND against every workspace root (`/assets/x.png` in a site or wiki). Schemes → none.
 * Obsidian targets are not resolved here (see `wikiKey`).
 */
function refPaths(r: Ref, fileDir: string, roots: string[]): string[] {
  if (r.kind === 'embed' || r.kind === 'wiki') return [];
  let p = r.target;
  if (/^[a-z][a-z0-9+.-]+:/i.test(p) || p.startsWith('//')) return [];
  p = p.split('#')[0].split('?')[0];
  if (!p) return [];
  try { p = decodeURIComponent(p); } catch { /* keep as written */ }
  if (!p.startsWith('/')) return [posix.join(fileDir, p)];
  return [posix.normalize(p), ...roots.map((root) => posix.join(root, p))];
}

/** Obsidian target as a path suffix key: matches a file whose path ends with `/<target>`. */
const wikiKey = (r: Ref) => '/' + pathKey(r.target.replace(/^\.?\/+/, ''));

/** Resolved reference keys of one markdown text. `nonImage` = those a webview image removal cannot take away. */
export function resolveRefs(text: string, fileDir: string, roots: string[]) {
  const all = new Set<string>(), nonImage = new Set<string>();
  const wikis: string[] = [], nonImageWikis: string[] = [];
  for (const r of imageRefs(text)) {
    if (r.kind === 'embed' || r.kind === 'wiki') { wikis.push(wikiKey(r)); nonImageWikis.push(wikiKey(r)); continue; }
    for (const p of refPaths(r, fileDir, roots)) {
      all.add(pathKey(p));
      if (r.kind === 'link' || r.kind === 'def') nonImage.add(pathKey(p));
    }
  }
  const has = (set: Set<string>, ws: string[], file: string) => set.has(pathKey(file)) || ws.some((w) => pathKey(file).endsWith(w));
  return {
    /** Does this text reference `file` (absolute POSIX path) in any form? */
    refers: (file: string) => has(all, wikis, file),
    /** …through a link, a definition or an Obsidian embed/link (things that stay after the image nodes are removed)? */
    refersNonImage: (file: string) => has(nonImage, nonImageWikis, file),
  };
}
