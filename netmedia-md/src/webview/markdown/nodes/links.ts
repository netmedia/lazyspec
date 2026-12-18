// Links and reference definitions: `[label]: url "title"` lines stay verbatim (rawBlock) where they stand, and
// links/images written as `[text][label]`, `[text][]` or `[label]` keep that form on save while their target is unchanged.
import { InputRule } from '@tiptap/core';
import Link from '@tiptap/extension-link';

const DEF_LINE = / {0,3}\[((?:[^\[\]\\\n]|\\.)+)\]:[ \t]*(?:<([^<>\n]*)>|([^\s<>]+))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\)))?[ \t]*/;
export const DEF_BLOCK = new RegExp(`^(?:${DEF_LINE.source}(?:\\n|$))+`);
const normLabel = (l: string) => l.trim().replace(/\s+/g, ' ').toLowerCase();
type RefDef = { href: string; title: string | null };
let refDefs = new Map<string, RefDef>();
/** Cached source projections depend on the active reference definitions as well as document identity. */
export const referenceContext = (): ReadonlyMap<string, RefDef> => refDefs;
/** Collect the document's reference definitions (outside code fences). Call before parsing a body. */
export function setRefDefs(body: string) {
  refDefs = new Map();
  let fence = '';
  for (const line of body.split(/\r?\n/)) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) { fence = !fence ? f[1] : line.trim().startsWith(fence) ? '' : fence; continue; }
    if (fence) continue;
    const m = new RegExp(`^${DEF_LINE.source}$`).exec(line);
    if (m && !m[1].startsWith('^') && !refDefs.has(normLabel(m[1]))) refDefs.set(normLabel(m[1]), { href: m[2] ?? m[3], title: m[4] ?? m[5] ?? m[6] ?? null });
  }
}
/** `[text][label]` · `[text][]` · `[label]` (shortcut) — only when the label is defined in this document. */
export function matchRef(src: string): { raw: string; text: string; label: string; style: 'full' | 'collapsed' | 'shortcut'; def: RefDef } | undefined {
  const m = /^\[((?:[^\[\]\\]|\\.)*)\](?:\[((?:[^\[\]\\]|\\.)*)\])?/.exec(src);
  if (!m) return undefined;
  const style = m[2] === undefined ? 'shortcut' : m[2] === '' ? 'collapsed' : 'full';
  if (style === 'shortcut' && /^[(:]/.test(src.slice(m[0].length))) return undefined; // inline link or a definition
  const label = style === 'full' ? m[2] : m[1];
  const def = refDefs.get(normLabel(label));
  return def && label.trim() ? { raw: m[0], text: m[1], label, style, def } : undefined;
}
export const refTail = (text: string, a: any) => (a.refStyle === 'full' ? `[${text}][${a.ref}]` : a.refStyle === 'collapsed' ? `[${text}][]` : `[${text}]`);
/** Ref form only while the node still points where the definition does; otherwise fall back to an inline link. */
export const keepsRef = (a: any, href: string) => !!a?.ref && refDefs.get(normLabel(a.ref))?.href === href;
export const refAttrs = { ref: { default: null, rendered: false }, refStyle: { default: null, rendered: false } };

/** Link destination: `<…>` when it contains spaces, angle brackets or unbalanced parentheses (CommonMark). */
function dest(href: string): string {
  let depth = 0;
  for (const c of href) {
    if (c === '(') depth++;
    else if (c === ')' && --depth < 0) break;
  }
  return /[\s<>]/.test(href) || depth !== 0 ? `<${href.replace(/[<>]/g, (c) => encodeURIComponent(c))}>` : href;
}
export const linkTail = (href: string, title?: string | null) => `(${dest(href)}${title ? ` "${title.replace(/"/g, '\\"')}"` : ''})`;

/** Link that also wraps non-text inline nodes (linked images / badges). */
export const LinkAll = Link.extend({
  addAttributes() {
    return { ...this.parent?.(), ...refAttrs };
  },
  // Typing `[text](url)` turns into a link (instead of saving as escaped `\[text\](url)`); not after `!` or `\`.
  addInputRules() {
    return [
      new InputRule({
        find: /(?:^|[^!\\\]])\[([^[\]\n]+)\]\(([^()\s]+)\)$/,
        handler: ({ state, range, match }) => {
          const from = range.from + (match[0].length - (match[1].length + match[2].length + 4));
          state.tr.replaceWith(from, range.to, state.schema.text(match[1], [this.type.create({ href: match[2] })])).removeStoredMark(this.type);
        },
      }),
    ];
  },
  markdownTokenizer: {
    name: 'refLink',
    level: 'inline',
    start: (src: string) => src.indexOf('['),
    tokenize(src: string, _tokens: any, h: any) {
      const r = matchRef(src);
      return r ? { type: 'link', raw: r.raw, text: r.text, href: r.def.href, title: r.def.title, ref: r.label, refStyle: r.style, tokens: h.inlineTokens(r.text) } : undefined;
    },
  },
  parseMarkdown(token: any, h: any) {
    const attrs = { href: token.href, title: token.title || null, ref: token.ref ?? null, refStyle: token.refStyle ?? null };
    const content = h.parseInline(token.tokens || []).map((n: any) => (n.type === 'text' ? n : { ...n, marks: [...(n.marks ?? []), { type: 'link', attrs }] }));
    return h.applyMark('link', content, attrs);
  },
  renderMarkdown: (node: any, h: any) => {
    const a = node.attrs ?? {};
    const text = h.renderChildren(node);
    return keepsRef(a, a.href ?? '') ? refTail(text, a) : `[${text}]${linkTail(a.href ?? '', a.title)}`;
  },
});
