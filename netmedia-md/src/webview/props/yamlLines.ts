// Line-oriented YAML frontmatter editor (pure, no DOM). Parses only top-level `key:` entries and edits exactly the
// lines of the one entry touched; every other byte (comments, order, quoting, blank lines, CRLF, fences) is kept.
// Anything it does not fully understand is kind 'complex': listed read-only, never rewritten.

export type PropKind = 'text' | 'number' | 'date' | 'checkbox' | 'tags' | 'complex';
export type Prop = { index: number; key: string; kind: PropKind; value: string; items: string[]; raw: string };
type Style = 'plain' | 'double' | 'single';
type Scalar = { value: string; style: Style };
type Entry = Prop & {
  start: number; end: number; // line range [start, end) inside the lines array
  keyRaw: string; sep: string; comment: string; style: Style; flow: boolean; indent: string; itemRaws: string[];
};

const NUMBER = /^-?(0|[1-9]\d*)(\.\d+)?$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const KEY = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^\s#'"[\]{},&*!|>%@`?:-][^:]*?|-[^\s:-][^:]*?)(\s*):(?:([ \t]+)(.*))?$/;
const FENCE = /^---[ \t]*$/;

const content = (line: string) => line.replace(/\r?\n$/, '');
const terminator = (line: string) => /\r?\n$/.exec(line)?.[0] ?? '';

function load(fm: string) {
  const lines = fm.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  if (lines.length < 2 || !FENCE.test(content(lines[0]!))) return null;
  const close = lines.findIndex((l, i) => i > 0 && FENCE.test(content(l)));
  if (close < 0) return null;
  return { lines, close, eol: terminator(lines[0]!) || '\n' };
}

/** Splits a scalar's trailing ` # comment` (outside quotes) from its text. */
function splitComment(s: string): { text: string; comment: string } {
  let q = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (q === '"' && c === '\\') i++;
      else if (c === q) q = '';
    } else if ((c === '"' || c === "'") && (i === 0 || /[\s[,]/.test(s[i - 1]))) q = c;
    else if (c === '#' && (i === 0 || /\s/.test(s[i - 1]))) {
      const text = s.slice(0, i).replace(/\s+$/, '');
      return { text, comment: s.slice(text.length) };
    }
  }
  return { text: s.replace(/\s+$/, ''), comment: '' };
}

function parseScalar(s: string, flow = false): Scalar | undefined {
  s = s.trim();
  if (s[0] === '"') {
    if (s.length < 2 || !/^"(?:[^"\\]|\\.)*"$/.test(s)) return undefined;
    let bad = false;
    const value = s.slice(1, -1).replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_, e: string) => {
      if (e[0] === 'u') return String.fromCharCode(parseInt(e.slice(1), 16));
      const m: Record<string, string> = { n: '\n', t: '\t', '"': '"', '\\': '\\', '/': '/' };
      if (!(e in m)) bad = true;
      return m[e] ?? '';
    });
    return bad ? undefined : { value, style: 'double' };
  }
  if (s[0] === "'") {
    if (s.length < 2 || !/^'(?:[^']|'')*'$/.test(s)) return undefined;
    return { value: s.slice(1, -1).replace(/''/g, "'"), style: 'single' };
  }
  if (/^[[{&*!|>%@`?]/.test(s) || (flow && /[[\]{}]/.test(s)) || /^-(\s|$)/.test(s)) return undefined;
  return { value: s, style: 'plain' };
}

function splitFlow(inner: string): string[] | undefined {
  const parts: string[] = [];
  let cur = '', q = '';
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i];
    if (q) {
      cur += c;
      if (q === '"' && c === '\\') cur += inner[++i] ?? '';
      else if (c === q) q = '';
    } else if (c === '"' || c === "'") { q = c; cur += c; }
    else if (c === ',') { parts.push(cur); cur = ''; }
    else cur += c;
  }
  if (q) return undefined;
  if (cur.trim() || parts.length) parts.push(cur);
  return parts.length && !parts[parts.length - 1].trim() ? parts.slice(0, -1) : parts;
}

function inferKind(plain: string): PropKind {
  if (plain === 'true' || plain === 'false') return 'checkbox';
  if (NUMBER.test(plain)) return 'number';
  if (DATE.test(plain)) return 'date';
  return 'text';
}

function keyName(raw: string): string {
  const s = parseScalar(raw);
  return s ? s.value : raw;
}

function classify(e: Entry, lines: string[]) {
  const block = lines.slice(e.start + 1, e.end).map(content);
  const first = KEY.exec(content(lines[e.start]))!;
  const { text, comment } = splitComment(first[4] ?? '');
  e.comment = comment;
  e.raw = [first[4] ?? '', ...block].join('\n').trim();
  e.kind = 'complex';
  e.value = '';
  if (!text) {
    if (!block.length) { e.kind = 'text'; return; }
    const m = block.map((l) => /^(\s*)-[ \t]+(.*)$/.exec(l));
    if (m.some((x) => !x)) return;
    const items: string[] = [];
    for (const x of m) {
      const sc = parseScalar(splitComment(x![2]).text);
      if (!sc || !x![2].trim()) return;
      items.push(sc.value);
    }
    e.kind = 'tags'; e.items = items; e.indent = m[0]![1]; e.itemRaws = block;
    return;
  }
  if (block.length) return; // multi-line plain/quoted scalar or stray lines
  if (text[0] === '[') {
    if (text[text.length - 1] !== ']') return;
    const parts = splitFlow(text.slice(1, -1));
    const items = parts?.map((p) => parseScalar(p, true));
    if (!parts || items!.some((i) => !i || (i.style === 'plain' && !i.value))) return;
    e.kind = 'tags'; e.flow = true; e.items = items!.map((i) => i!.value);
    return;
  }
  const sc = parseScalar(text);
  if (!sc) return;
  e.style = sc.style; e.value = sc.value;
  e.kind = sc.style === 'plain' ? inferKind(sc.value) : 'text';
  if (sc.style === 'plain' && /^(null|~)$/i.test(sc.value)) { e.value = ''; e.kind = 'text'; }
}

function scan(fm: string) {
  const doc = load(fm);
  if (!doc) return null;
  const { lines, close } = doc;
  const entries: Entry[] = [];
  let cur: Entry | undefined;
  const weird = new Set<Entry>(); // entries followed by lines this parser does not understand
  for (let i = 1; i < close; i++) {
    const c = content(lines[i]);
    if (!c.trim() || /^#/.test(c)) continue;
    const k = KEY.exec(c);
    if (cur && (/^\s/.test(c) || (/^-([ \t]|$)/.test(c) && !splitComment(KEY.exec(content(lines[cur.start]))![4] ?? '').text))) cur.end = i + 1;
    else if (k) {
      cur = { index: entries.length, key: keyName(k[1]), kind: 'complex', value: '', items: [], raw: '', start: i, end: i + 1, keyRaw: k[1], sep: k[3] ?? '', comment: '', style: 'plain', flow: false, indent: '  ', itemRaws: [] };
      entries.push(cur);
    } else if (cur) { cur.end = i + 1; weird.add(cur); }
  }
  for (const e of entries) {
    classify(e, lines);
    if (weird.has(e)) e.kind = 'complex';
  }
  return { ...doc, entries };
}

export function parseProps(fm: string): Prop[] {
  return (scan(fm)?.entries ?? []).map(({ index, key, kind, value, items, raw }) => ({ index, key, kind, value, items, raw }));
}

const needsQuote = (v: string, flow: boolean) =>
  v !== v.trim() || /^[-?:,[\]{}#&*!|>'"%@`]/.test(v) || /: |:$| #/.test(v) || (flow && /[,[\]{}]/.test(v)) || /[\r\n]/.test(v) || /^(null|~|yes|no|on|off)$/i.test(v);
const dq = (v: string) => '"' + v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ') + '"';

/** Format a text value, keeping the entry's quoting style when it still fits. */
function fmtText(v: string, style: Style, flow = false): string {
  v = v.replace(/\r?\n/g, ' ');
  if (style === 'single' && !/[\r\n]/.test(v)) return "'" + v.replace(/'/g, "''") + "'";
  if (style === 'double') return dq(v);
  return needsQuote(v, flow) || inferKind(v) !== 'text' ? dq(v) : v;
}

function replaceLines(doc: { lines: string[] }, e: Entry, out: string[], eol: string): string {
  const term = terminator(doc.lines[e.end - 1]) || eol;
  const lines = doc.lines.slice();
  lines.splice(e.start, e.end - e.start, ...(out.length ? [out.join(eol) + term] : []));
  return lines.join('');
}

/** Sets a value: a string for text/number/date/checkbox, a string[] for tags. Returns fm unchanged when not applicable. */
export function setValue(fm: string, index: number, value: string | string[]): string {
  const doc = scan(fm);
  const e = doc?.entries[index];
  if (!doc || !e || e.kind === 'complex') return fm;
  const head = e.keyRaw + ':';
  const sep = e.sep || ' ';
  if (e.kind === 'tags') {
    if (!Array.isArray(value)) return fm;
    const items = value.map((v) => v.trim()).filter(Boolean);
    if (e.flow || !items.length) {
      return replaceLines(doc, e, [head + sep + '[' + items.map((i) => fmtText(i, 'plain', true)).join(', ') + ']' + e.comment], doc.eol);
    }
    const old = e.items;
    const out = [head + (e.comment || '')];
    items.forEach((it, i) => out.push(old[i] === it && e.itemRaws[i] ? e.itemRaws[i] : e.indent + '- ' + fmtText(it, 'plain')));
    return replaceLines(doc, e, out, doc.eol);
  }
  if (Array.isArray(value)) return fm;
  const v = value.replace(/\r?\n/g, ' ');
  let text: string;
  if (e.kind === 'text') text = v ? fmtText(v, e.style) : '';
  else if (e.kind === 'checkbox') text = v === 'true' ? 'true' : 'false';
  else if (e.kind === 'number') { if (v && !NUMBER.test(v)) return fm; text = v; }
  else { if (v && !DATE.test(v)) return fm; text = v; }
  const line = text ? head + sep + text + e.comment : head + e.comment;
  return replaceLines(doc, e, [line], doc.eol);
}

const validKey = (k: string) => k.trim() !== '' && !/[\r\n]/.test(k);
const fmtKey = (k: string) => (/^[A-Za-z0-9_][\w .\/-]*$/.test(k) && k === k.trim() ? k : dq(k));

/** Renames a key; null when the name is empty or already used. */
export function renameKey(fm: string, index: number, name: string): string | null {
  const doc = scan(fm);
  const e = doc?.entries[index];
  name = name.trim();
  if (!doc || !e || !validKey(name) || doc.entries.some((x) => x.index !== index && x.key === name)) return null;
  if (name === e.key) return fm;
  const first = content(doc.lines[e.start]);
  const lines = doc.lines.slice();
  lines[e.start] = fmtKey(name) + first.slice(e.keyRaw.length) + terminator(doc.lines[e.start]);
  return lines.join('');
}

export function deleteProp(fm: string, index: number): string {
  const doc = scan(fm);
  const e = doc?.entries[index];
  if (!doc || !e) return fm;
  const lines = doc.lines.slice();
  lines.splice(e.start, e.end - e.start);
  // `---` directly followed by `---` is not frontmatter to splitFrontmatter: keep one blank line between fences
  if (lines.findIndex((l, i) => i > 0 && FENCE.test(content(l))) === 1) lines.splice(1, 0, doc.eol);
  return lines.join('');
}

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }; // local date, like `@today`

/** Appends `key:` (default value per kind) before the closing fence; null when the key is empty or already used. */
export function addProp(fm: string, key: string, kind: Exclude<PropKind, 'complex'>): string | null {
  const doc = scan(fm);
  key = key.trim();
  if (!doc || !validKey(key) || doc.entries.some((x) => x.key === key)) return null;
  const dflt = { text: '', number: '0', date: today(), checkbox: 'false', tags: '[]' }[kind];
  const line = fmtKey(key) + ':' + (dflt ? ' ' + dflt : '') + doc.eol;
  const lines = doc.lines.slice();
  const body = lines.slice(1, doc.close);
  // all-blank body (e.g. fresh `---\n\n---`) → the new line takes its place
  const at = body.every((l) => !content(l).trim()) ? 1 : doc.close;
  lines.splice(at, at === 1 ? doc.close - 1 : 0, line);
  return lines.join('');
}

export const emptyFrontmatter = () => '---\n\n---\n';
