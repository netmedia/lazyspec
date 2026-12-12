// Pure helper: the line of a markdown text that links to a target, with link syntax reduced to its visible text.
import { posix } from 'node:path';
import { imageRefs, pathKey } from './imageRefs';

/** `[text](url)` / `![alt](url)` / `[[x|label]]` → visible text; collapse whitespace; cut to `max` chars. */
export function plainLine(line: string, max = 160): string {
  const s = line
    .replace(/!?\[((?:[^\[\]\\]|\\.)*)\]\([^)]*\)/g, '$1')
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/^\s{0,3}(?:#{1,6}\s+|[-*+]\s+|>\s*)+/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/** First line of `text` holding a link that resolves to `target` (absolute POSIX path). */
export function linkLine(text: string, fileDir: string, target: string): string {
  const want = pathKey(target);
  for (const line of text.split(/\r?\n/)) {
    if (!line.includes('](') && !line.includes('[[') && !/^\s{0,3}\[[^\]]+\]:/.test(line)) continue;
    for (const r of imageRefs(line)) {
      if (r.kind === 'embed' || r.kind === 'wiki' || /^[a-z][a-z0-9+.-]+:/i.test(r.target)) continue;
      let p = r.target.split('#')[0].split('?')[0];
      if (!p) continue;
      try { p = decodeURIComponent(p); } catch { /* as written */ }
      if (pathKey(p.startsWith('/') ? posix.normalize(p) : posix.join(fileDir, p)) === want) return plainLine(line);
    }
  }
  return '';
}
