// Flowchart statement lexer: reads one node/edge statement line (`a["A"] -->|x| b{"B"} --> c`) into node and arrow tokens
// with character spans, so patch.ts can replace a single token and keep every other byte. Also owns the classic delimiter
// table, label (un)escaping, the id scan (hyphenated ids), `class`/`style`/`click` targets and a lenient id scan for lines
// the strict lexer leaves raw (`&`, `:::`, `--o`, edge ids).
// Pure string code: no DOM, never throws.
import { resolveShape } from '../shapes/catalog';
import { EDGE_OPERATORS, EDGE_TYPES, type EdgeKind } from './types';

export interface NodeDecl {
  label: string;
  shape: string;
  syntax: 'classic' | 'at';
}
export interface NodeTok {
  id: string;
  /** Span of the whole token (id + shape) within the line. */
  start: number;
  end: number;
  decl: NodeDecl | null;
}
export interface ArrowTok {
  start: number;
  end: number;
  kind: EdgeKind;
  id?: string;
  operator?: string;
  label: string;
}
/** `nodes.length === arrows.length + 1`; arrow k links nodes k and k + 1. */
export interface Statement {
  nodes: NodeTok[];
  arrows: ArrowTok[];
}

/** Classic delimiters, longest opener first, with their closers and the shape short name each pair means. */
const CLASSIC: ReadonlyArray<readonly [string, ReadonlyArray<readonly [string, string]>]> = [
  ['(((', [[')))', 'dbl-circ']]],
  ['((', [['))', 'circle']]],
  ['([', [['])', 'stadium']]],
  ['(', [[')', 'rounded']]],
  ['[[', [[']]', 'fr-rect']]],
  ['[(', [[')]', 'cyl']]],
  ['[/', [['/]', 'lean-r'], ['\\]', 'trap-b']]],
  ['[\\', [['\\]', 'lean-l'], ['/]', 'trap-t']]],
  ['[', [[']', 'rect']]],
  ['{{', [['}}', 'hex']]],
  ['{', [['}', 'diam']]],
  ['>', [[']', 'odd']]],
];

export function classicFor(shape: string): readonly [string, string] | undefined {
  return resolveShape(shape)?.classic; // the shape catalog is the single alias table
}

export const unescapeLabel = (s: string): string => s.replace(/#quot;/g, '"').replace(/#124;/g, '|');
const isMarkdown = (s: string): boolean => s.length >= 2 && s.startsWith('`') && s.endsWith('`');
/** A label as a quoted Mermaid string: markdown strings verbatim, otherwise `"` → `#quot;`. */
export const quoteLabel = (s: string): string => (isMarkdown(s) ? `"${s}"` : `"${s.replace(/"/g, '#quot;')}"`);

const WORD = /[\p{L}\p{N}_]+/uy;
const isWord = (c: string | undefined): boolean => c !== undefined && /[\p{L}\p{N}_]/u.test(c);

export function skipWs(s: string, i: number): number {
  while (i < s.length && (s[i] === ' ' || s[i] === '\t')) i++;
  return i;
}

/** A node id at i: word characters, joined by single hyphens (`step-1`, `order-to-cash`). A hyphen belongs to the id only
 *  when exactly one is followed by a word character, so `a-->b`, `a---b`, `a--o b`, `a-.->b` still end the id before the arrow. */
export function readId(s: string, i: number): { id: string; end: number } | null {
  WORD.lastIndex = i;
  if (!WORD.exec(s)) return null;
  let end = WORD.lastIndex;
  while (s[end] === '-' && isWord(s[end + 1])) {
    WORD.lastIndex = end + 1;
    WORD.exec(s);
    end = WORD.lastIndex;
  }
  return { id: s.slice(i, end), end };
}

/** Node ids a `class a,b x`, `style a …` or `click a …` line names, with the keyword; null for any other line. */
export function directiveRefs(line: string): { kind: 'class' | 'style' | 'click'; ids: string[] } | null {
  const m = /^\s*(class|style|click)\s+(\S+)/.exec(line);
  if (!m) return null;
  const kind = m[1] as 'class' | 'style' | 'click';
  return { kind, ids: (kind === 'class' ? m[2].split(',') : [m[2]]).filter(Boolean) };
}

/** A `"…"` string at i (markdown "`…`" kept with its backticks). */
function readQuoted(s: string, i: number): { text: string; end: number } | null {
  if (s[i] !== '"') return null;
  if (s[i + 1] === '`') {
    const e = s.indexOf('`"', i + 2);
    return e < 0 ? null : { text: s.slice(i + 1, e + 1), end: e + 2 };
  }
  const e = s.indexOf('"', i + 1);
  return e < 0 ? null : { text: unescapeLabel(s.slice(i + 1, e)), end: e + 1 };
}

function readClassic(s: string, i: number): { decl: NodeDecl; end: number } | null {
  for (const [open, closers] of CLASSIC) {
    if (!s.startsWith(open, i)) continue;
    let k = i + open.length;
    if (s[k] === '"') {
      const q = readQuoted(s, k);
      if (!q) return null;
      for (const [close, shape] of closers)
        if (s.startsWith(close, q.end)) return { decl: { label: q.text, shape, syntax: 'classic' }, end: q.end + close.length };
      return null;
    }
    let best: { at: number; close: string; shape: string } | null = null;
    for (const [close, shape] of closers) {
      const at = s.indexOf(close, k);
      if (at >= 0 && (!best || at < best.at)) best = { at, close, shape };
    }
    if (!best) return null;
    const label = unescapeLabel(s.slice(k, best.at).trim());
    k = best.at + best.close.length;
    return { decl: { label, shape: best.shape, syntax: 'classic' }, end: k };
  }
  return null;
}

/** `@{ shape: x, label: "…" }` at i. Strict mode rejects any other key (icon, img, pos, w, h …). */
function readAt(s: string, i: number, id: string, lenient: boolean): { decl: NodeDecl; end: number } | null {
  if (!s.startsWith('@{', i)) return null;
  let j = i + 2;
  let quoted = false;
  for (; j < s.length; j++) {
    if (s[j] === '"') quoted = !quoted;
    else if (s[j] === '}' && !quoted) break;
  }
  if (j >= s.length) return null;
  const inner = s.slice(i + 2, j);
  const pair = /\s*([A-Za-z]+)\s*:\s*("[^"]*"|[^,]*?)\s*(?:,|$)/y;
  const keys: Record<string, string> = {};
  let p = 0;
  while (p < inner.length && inner.slice(p).trim()) {
    pair.lastIndex = p;
    const m = pair.exec(inner);
    if (!m || pair.lastIndex === p) return null;
    keys[m[1]] = m[2];
    p = pair.lastIndex;
  }
  if (!lenient && Object.keys(keys).some((k) => k !== 'shape' && k !== 'label')) return null;
  const rawLabel = keys.label;
  let label = id;
  if (rawLabel !== undefined) {
    const q = rawLabel.startsWith('"') ? readQuoted(rawLabel, 0) : null;
    label = q ? q.text : unescapeLabel(rawLabel.trim());
  }
  const shape = keys.shape?.trim() || 'rect';
  if (!/^[\w-]+$/.test(shape)) return null;
  return { decl: { label, shape, syntax: 'at' }, end: j + 1 };
}

/** One node token at i (no leading whitespace skipping). Rejects `:::class` and edge-id `@` suffixes. */
export function readNodeTok(s: string, i: number): NodeTok | null {
  const r = readId(s, i);
  if (!r) return null;
  let end = r.end;
  let decl: NodeDecl | null = null;
  if (s.startsWith('@{', end)) {
    const a = readAt(s, end, r.id, false);
    if (!a) return null;
    ({ decl, end } = a);
  } else {
    const c = readClassic(s, end);
    if (c) ({ decl, end } = c);
  }
  if (s[end] === ':' || s[end] === '@') return null;
  return { id: r.id, start: i, end, decl };
}

const PLAIN = /[<ox]?(?:-\.+-+|={2,}|-{2,})[>ox]?/y;
const TEXT_OPEN = /(--|-\.|==)\s+/y;
const TEXT_CLOSE: Readonly<Record<string, RegExp>> = {
  '--': /\s*(-{2,}>|-{3,}(?![ox-]))/y,
  '-.': /\s*(\.+-+>?)/y,
  '==': /\s*(={2,}>?)/y,
};

function kindOf(token: string): EdgeKind | null {
  const normal = token.replace(/-\.+-+/, '-.-').replace(/={2,}/, '==').replace(/-{2,}/,
    (part) => token === part && part.length >= 3 ? '---' : '--');
  if (normal === '-->') return 'arrow';
  if (normal === '---') return 'open';
  if (normal === '-.->') return 'dotted';
  if (normal === '==>') return 'thick';
  if (token === '===') return token;
  if (/^={3,}$/.test(token)) return '===';
  return Object.prototype.hasOwnProperty.call(EDGE_TYPES, normal) ? normal as EdgeKind : null;
}

function arrowSpelling(token: string, kind: EdgeKind) {
  return token === (EDGE_OPERATORS[kind as keyof typeof EDGE_OPERATORS] ?? kind) ? {} : { operator: token };
}

/** One arrow at i (no leading whitespace): `-->`, `---`, `-.->`, `==>` (any length), `|label|`, or `-- label -->` forms. */
export function readArrowTok(s: string, i: number): ArrowTok | null {
  const named = readId(s, i);
  const id = named && s[named.end] === '@' ? named.id : undefined;
  const start = id ? named!.end + 1 : i;
  PLAIN.lastIndex = start;
  const m = PLAIN.exec(s);
  const plainKind = m && kindOf(m[0]);
  if (m && plainKind) {
    let end = PLAIN.lastIndex;
    let label = '';
    const p = skipWs(s, end);
    if (s[p] === '|') {
      const q = skipWs(s, p + 1);
      if (s[q] === '"') {
        const str = readQuoted(s, q);
        if (!str) return null;
        const close = skipWs(s, str.end);
        if (s[close] !== '|') return null;
        label = str.text;
        end = close + 1;
      } else {
        const close = s.indexOf('|', p + 1);
        if (close < 0) return null;
        label = unescapeLabel(s.slice(p + 1, close).trim());
        end = close + 1;
      }
    }
    return { start: i, end, kind: plainKind, label, ...arrowSpelling(m[0], plainKind), ...(id ? { id } : {}) };
  }
  TEXT_OPEN.lastIndex = start;
  const o = TEXT_OPEN.exec(s);
  if (!o) return null;
  let k = TEXT_OPEN.lastIndex;
  const closeRe = TEXT_CLOSE[o[1]];
  let label: string;
  if (s[k] === '"') {
    const q = readQuoted(s, k);
    if (!q) return null;
    label = q.text;
    k = q.end;
  } else {
    let found = -1;
    for (let j = k + 1; j < s.length && found < 0; j++) {
      if (s[j] === '|' || s[j] === '"') return null;
      closeRe.lastIndex = j;
      if (closeRe.exec(s)) found = j;
    }
    if (found < 0) return null;
    label = unescapeLabel(s.slice(k, found).trim());
    k = found;
    if (!label) return null;
  }
  closeRe.lastIndex = k;
  const c = closeRe.exec(s);
  if (!c) return null;
  const token = o[1] === '-.' ? '-' + c[1] : c[1];
  const kind = kindOf(token);
  return kind ? { start: i, end: closeRe.lastIndex, kind, label, ...arrowSpelling(token, kind), ...(id ? { id } : {}) } : null;
}

/** A whole statement line (`a`, `a[x]`, `a --> b -- y --> c;`), or null when any part is outside the supported subset. */
export function lexStatement(s: string): Statement | null {
  const first = readNodeTok(s, skipWs(s, 0));
  if (!first) return null;
  const nodes: NodeTok[] = [first];
  const arrows: ArrowTok[] = [];
  let i = first.end;
  for (;;) {
    const j = skipWs(s, i);
    if (j >= s.length) break;
    if (s[j] === ';') {
      if (skipWs(s, j + 1) >= s.length) break;
      return null;
    }
    const a = readArrowTok(s, j);
    if (!a) return null;
    const n = readNodeTok(s, skipWs(s, a.end));
    if (!n) return null;
    arrows.push(a);
    nodes.push(n);
    i = n.end;
  }
  return { nodes, arrows };
}

const LOOSE_ARROW = /(?:([\p{L}\p{N}_]+)@)?[<ox]?(?:[-=.~]{2,}|-\.)[-=.>ox~]*(?:\s*\|(?:"[^"]*"|[^|]*)\|)?/uy;

/** Best-effort node references in a line the strict lexer rejected (`a & b --> c`, `a:::x --> b`, `a e1@--> b`, `a --o b`,
 *  `a@{ icon: … }`), so raw-only nodes still exist in the model. Edge ids (`e1@-->`) are returned apart. Null when unsure. */
export function looseRefs(s: string): { nodes: { id: string; decl: NodeDecl | null }[]; edgeIds: string[] } | null {
  const nodes: { id: string; decl: NodeDecl | null }[] = [];
  const edgeIds: string[] = [];
  let i = skipWs(s, 0);
  for (;;) {
    const r = readId(s, i);
    if (!r) return null;
    let end = r.end;
    let decl: NodeDecl | null = null;
    const d = s.startsWith('@{', end) ? readAt(s, end, r.id, true) : readClassic(s, end);
    if (d) ({ decl, end } = d);
    const cls = /:::[\w-]+/y;
    cls.lastIndex = end;
    if (cls.exec(s)) end = cls.lastIndex;
    nodes.push({ id: r.id, decl });
    i = skipWs(s, end);
    if (i >= s.length || (s[i] === ';' && skipWs(s, i + 1) >= s.length)) return { nodes, edgeIds };
    if (s[i] === '&') {
      i = skipWs(s, i + 1);
      continue;
    }
    const strict = readArrowTok(s, i);
    if (strict) { if (strict.id) edgeIds.push(strict.id); i = strict.end; }
    else {
      LOOSE_ARROW.lastIndex = i;
      const m = LOOSE_ARROW.exec(s);
      if (!m) return null;
      if (m[1]) edgeIds.push(m[1]);
      i = LOOSE_ARROW.lastIndex;
    }
    i = skipWs(s, i);
  }
}
