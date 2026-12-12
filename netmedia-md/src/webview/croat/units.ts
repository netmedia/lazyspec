// Live croat, the pure part of "what to check": the proofread units are the textblocks outside code (paragraphs, headings,
// list items, quotes, table cells, toggle titles); code blocks, mermaid, raw HTML and `$$` math are code nodes and skipped,
// frontmatter/Properties is never in the document. Each unit's plain text, hash and offset map are memoized per immutable
// node, so a pass over an unchanged document is cheap. A block "changed since the last check" when its text hash has no
// cached result; pending checks go visible blocks first, in batches.
import type { Node as PMNode } from '@tiptap/pm/model';
import { CROAT_MAX_BYTES } from '../../protocol';
import type { CroatLiveItem } from '../../protocol';
import { textMap } from './textMap';
import type { TextMap } from './textMap';

export interface ProofUnit {
  /** Document position of the textblock; its content starts at pos + 1. */
  pos: number;
  node: PMNode;
  /** Plain text sent to croat (code spans and atoms become placeholders, see textMap). */
  text: string;
  hash: string;
  /** croat offsets → positions relative to the block's content start. */
  map: TextMap;
}

type Memo = { text: string; hash: string; map: TextMap } | null;
const memo = new WeakMap<PMNode, Memo>();
const utf8 = new TextEncoder();

/** FNV-1a over UTF-16 code units, twice with different seeds, plus the length: a cache key, not a security hash. */
export function textHash(s: string): string {
  let a = 0x811c9dc5, b = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return `${s.length.toString(36)}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

/** Real words remain once the placeholders for code and atoms are removed. */
const hasWords = (t: string) => /\p{L}/u.test(t.replace(/kod|￼/g, ''));

function unitOf(node: PMNode): Memo {
  let m = memo.get(node);
  if (m !== undefined) return m;
  const map = textMap(node, 0, node.content.size); // positions relative to the block's content
  m = hasWords(map.text) && utf8.encode(map.text).length <= CROAT_MAX_BYTES ? { text: map.text, hash: textHash(map.text), map } : null;
  memo.set(node, m);
  return m;
}

/** Every proofreadable textblock in document order. */
export function proofUnits(doc: PMNode): ProofUnit[] {
  const out: ProofUnit[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code) return false; // codeBlock (mermaid included), rawBlock (HTML, $$ math, footnote defs)
    if (!node.isTextblock) return true;
    const m = unitOf(node);
    if (m) out.push({ pos, node, ...m });
    return false;
  });
  return out;
}

/** Blocks whose text has no cached result, each text once, those overlapping `visible` first (then document order). */
export function pendingChecks(units: ProofUnit[], cached: (hash: string) => boolean, visible?: { from: number; to: number }): CroatLiveItem[] {
  const seen = new Set<string>();
  const near: CroatLiveItem[] = [], far: CroatLiveItem[] = [];
  for (const u of units) {
    if (seen.has(u.hash) || cached(u.hash)) continue;
    seen.add(u.hash);
    const inView = !!visible && u.pos <= visible.to && u.pos + u.node.nodeSize >= visible.from;
    (inView ? near : far).push({ id: u.hash, text: u.text });
  }
  return [...near, ...far];
}

/** Take the next batch off the front of `pending`: at most `maxItems` and `maxBytes` (the first item always goes). */
export function nextBatch(pending: CroatLiveItem[], maxItems: number, maxBytes: number): CroatLiveItem[] {
  let bytes = 0, n = 0;
  while (n < pending.length && n < maxItems) {
    const b = utf8.encode(pending[n].text).length;
    if (n > 0 && bytes + b > maxBytes) break;
    bytes += b;
    n++;
  }
  return pending.splice(0, n);
}

/** None of the in-flight texts is still in the document: every block it checks changed again, so it can be cancelled. */
export const isStale = (inflight: string[], units: ProofUnit[]) => {
  const now = new Set(units.map((u) => u.hash));
  return inflight.every((h) => !now.has(h));
};
