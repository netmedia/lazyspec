// Pure helpers for raw `<img …>` HTML kept verbatim in rawInline/rawBlock nodes.
// Parsing is strict: the source must be exactly one <img> tag, optionally wrapped in one <a href>.
// Edits rewrite a single attribute in place, so the rest of the source stays byte-identical.

interface Attr { name: string; value: string; from: number; to: number }
interface ImgTag {
  /** Decoded attribute values; only whitelisted ones are ever used for display. */
  src: string; alt: string; title: string | null; width: string | null; height: string | null;
  link: string | null;
  attrs: Attr[];
  /** Offset where a new attribute is inserted (just before the img tag's `/>` or `>`). */
  insertAt: number;
}

const ATTR = /\s+([A-Za-z_:][-A-Za-z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/y;

function decodeAttr(s: string): string {
  return s.replace(/&(?:#(\d{1,7})|#[xX]([0-9A-Fa-f]{1,6})|(amp|quot|apos|lt|gt|#39));/g, (m, d, h, n) => {
    if (d || h) { const c = parseInt(d ?? h, d ? 10 : 16); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : m; }
    return ({ amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', '#39': "'" } as Record<string, string>)[n];
  });
}
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Attributes from `at` up to the tag end; returns them and the offset of the closing `/?>`, or null. */
function readAttrs(s: string, at: number): { attrs: Attr[]; close: number; end: number } | null {
  const attrs: Attr[] = [];
  let i = at;
  for (;;) {
    ATTR.lastIndex = i;
    const m = ATTR.exec(s);
    if (!m) break;
    attrs.push({ name: m[1].toLowerCase(), value: decodeAttr(m[2] ?? m[3] ?? m[4] ?? ''), from: i, to: ATTR.lastIndex });
    i = ATTR.lastIndex;
  }
  const close = /^\s*\/?>/.exec(s.slice(i));
  if (!close) return null;
  const ws = /^\s*/.exec(s.slice(i))![0].length;
  return { attrs, close: i + ws, end: i + close[0].length };
}

export function parseImgHtml(html: string): ImgTag | null {
  if (typeof html !== 'string' || html.length > 4000) return null;
  const lead = /^\s*/.exec(html)![0].length;
  let i = lead;
  let link: string | null = null;
  if (/^<a(?=\s)/i.test(html.slice(i))) {
    const a = readAttrs(html, i + 2);
    const href = a?.attrs.find((x) => x.name === 'href');
    if (!a || !href) return null;
    link = href.value;
    i = a.end + /^\s*/.exec(html.slice(a.end))![0].length;
  }
  if (!/^<img(?=[\s/>])/i.test(html.slice(i))) return null;
  const img = readAttrs(html, i + 4);
  if (!img) return null;
  let rest = html.slice(img.end);
  if (link !== null) {
    const close = /^\s*<\/a\s*>/i.exec(rest);
    if (!close) return null;
    rest = rest.slice(close[0].length);
  }
  if (rest.trim()) return null;
  const get = (n: string) => img.attrs.find((x) => x.name === n)?.value ?? null;
  const src = get('src');
  if (src === null) return null;
  return { src, alt: get('alt') ?? '', title: get('title'), width: get('width'), height: get('height'), link, attrs: img.attrs, insertAt: img.close };
}

/** Set (or with null, remove) one attribute of the <img>, leaving everything else untouched. */
export function setImgAttr(html: string, name: string, value: string | null): string {
  const t = parseImgHtml(html);
  if (!t) return html;
  const a = t.attrs.find((x) => x.name === name);
  const text = value === null ? '' : ` ${name}="${escapeAttr(value)}"`;
  if (a) return html.slice(0, a.from) + text + html.slice(a.to);
  if (value === null) return html;
  return html.slice(0, t.insertAt) + text + html.slice(t.insertAt);
}

/** Resize: new width; a numeric height scales with it so the aspect ratio holds. */
export function resizeImgHtml(html: string, width: number): string {
  const t = parseImgHtml(html);
  if (!t) return html;
  let out = html;
  const w0 = Number(t.width), h0 = Number(t.height);
  if (t.height !== null && /^\d+$/.test(t.height) && w0 > 0) out = setImgAttr(out, 'height', String(Math.max(1, Math.round((h0 * width) / w0))));
  else if (t.height !== null) out = setImgAttr(out, 'height', null);
  return setImgAttr(out, 'width', String(width));
}

/** The GitHub-supported HTML form of a markdown image with a size. */
export function buildImgHtml(o: { src: string; alt?: string | null; title?: string | null; width: number; link?: string | null }): string {
  const img = `<img src="${escapeAttr(o.src)}" alt="${escapeAttr(o.alt ?? '')}"${o.title ? ` title="${escapeAttr(o.title)}"` : ''} width="${o.width}">`;
  return o.link ? `<a href="${escapeAttr(o.link)}">${img}</a>` : img;
}

/** Display dimension: plain number or px/% only. */
export const safeDim = (v: string | null) => (v && /^\d{1,5}(?:\.\d+)?(?:px|%)?$/.test(v.trim()) ? v.trim().replace(/px$/, '') : null);

/** "my_logo-v2.png" → "my logo v2". */
export const altFromName = (name: string) => name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Comparable form of a relative src: no `<>`, query or hash; URI-decoded; `./` and `..` resolved; NFC, lower case. Schemes → null. */
export function normRel(src: string): string | null {
  let p = src.replace(/^<|>$/g, '');
  if (/^[a-z][a-z0-9+.-]+:/i.test(p) || p.startsWith('//')) return null;
  p = p.split('#')[0].split('?')[0];
  try { p = decodeURIComponent(p); } catch { /* as written */ }
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..' && out.length && out[out.length - 1] !== '..') out.pop();
    else out.push(seg);
  }
  return ((p.startsWith('/') ? '/' : '') + out.join('/')).normalize('NFC').toLowerCase();
}
export const sameFile = (a: string, b: string) => { const x = normRel(a); return x === null ? a === b : x === normRel(b); };

/** New file name in an existing src, keeping its folders, `./`, query/hash and encoding style. */
export function renameSrc(src: string, name: string): string {
  const cut = src.search(/[?#]/);
  const path = cut < 0 ? src : src.slice(0, cut);
  const i = path.lastIndexOf('/');
  const old = path.slice(i + 1);
  const raw = !/%[0-9A-Fa-f]{2}/.test(old) && encodeURIComponent(old) !== old; // written unencoded (`<a b.png>`)
  return path.slice(0, i + 1) + (raw ? name : encodeURIComponent(name)) + (cut < 0 ? '' : src.slice(cut));
}

/**
 * Would `<img …>` at `index` start a CommonMark type-7 HTML block that swallows the lines after it?
 * That happens when the tag opens its line (nothing before it in the paragraph) and more content follows
 * on the next lines: in the same paragraph (line break), or in the same container (a list item's or quote's next block).
 */
export function htmlBlockHazard(kids: { type: string; text?: string }[], index: number, inContainer: boolean, hasNextSibling: boolean): boolean {
  for (let i = 0; i < index; i++) if (kids[i].type !== 'text' || (kids[i].text ?? '').trim()) return false;
  const rest = kids.slice(index + 1);
  const restText = rest.map((k) => (k.type === 'hardBreak' ? '\n' : k.type === 'text' ? k.text ?? '' : 'x')).join('');
  if (restText.trim()) return /^[ \t]*\n/.test(restText);
  return inContainer && hasNextSibling;
}
