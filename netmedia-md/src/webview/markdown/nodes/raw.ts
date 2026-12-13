// Verbatim source nodes, so saving never drops or re-escapes what markdown can't represent faithfully:
// rawBlock (block HTML, footnote definitions, `$$` math, link reference definitions) and rawInline (inline HTML,
// `$…$` math, entities, `~sub~`).
import { Node, mergeAttributes } from '@tiptap/core';
import { DEF_BLOCK } from './links';

/**
 * rawBlock: verbatim source for anything markdown can't represent faithfully
 * (block HTML, footnote definitions, `$$` math, link reference definitions `[x]: url`).
 * Stored as plain text, rendered as muted monospace, serialized back unchanged.
 */
export const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  content: 'text*',
  marks: '',
  code: true,
  defining: true,
  isolating: true,
  parseHTML: () => [{ tag: 'pre[data-raw]', preserveWhitespace: 'full' }],
  renderHTML: ({ HTMLAttributes }) => ['pre', mergeAttributes(HTMLAttributes, { 'data-raw': '' }), ['code', 0]],
  markdownTokenName: 'rawBlock',
  markdownTokenizer: {
    name: 'rawBlock',
    level: 'block',
    start: (src: string) => {
      // A raw block can interrupt this paragraph only before its first blank line.
      const end = src.indexOf('\n\n');
      const paragraph = end < 0 ? src : src.slice(0, end);
      const m = /(^|\n)(\[\^[^\]\s]+\]:|\$\$| {0,3}\[(?!\^)[^\]\n]+\]:[ \t]*\S)/.exec(paragraph);
      return m ? m.index + (m[1] ? 1 : 0) : -1;
    },
    tokenize(src: string) {
      // Footnote definition: first line + indented / lazy continuation lines until a blank line
      // followed by a non-indented line.
      let m = /^\[\^[^\]\s]+\]:[^\n]*(?:\n(?:[ \t]+[^\n]*|[ \t]*(?=\n[ \t]+\S)))*(?:\n|$)/.exec(src);
      if (!m) {
        // $$ math block (multi-line, or single-line $$...$$)
        m = /^\$\$[^\n]*\$\$[ \t]*(?:\n|$)/.exec(src) || /^\$\$[ \t]*\n[\s\S]*?\n\$\$[ \t]*(?:\n|$)/.exec(src);
      }
      // Link reference definitions (one or more consecutive lines), kept where they are.
      if (!m) m = DEF_BLOCK.exec(src);
      if (!m) return undefined;
      return { type: 'rawBlock', raw: m[0], text: m[0].replace(/\n+$/, '') };
    },
  },
  parseMarkdown: (token: any) => {
    if (token.type === 'html' && !token.block) return null as any;
    const text = String(token.text ?? token.raw ?? '').replace(/\n+$/, '');
    return { type: 'rawBlock', content: text ? [{ type: 'text', text }] : [] };
  },
  renderMarkdown: (node: any) => (node.content ?? []).map((n: any) => n.text ?? '').join(''),
});

/** Block-level HTML (marked token `html`, block: true) is also kept verbatim. */
export const RawHtml = RawBlock.extend({
  name: 'rawHtml',
  markdownTokenName: 'html',
  markdownTokenizer: undefined,
  parseMarkdown: (token: any) => {
    if (!token.block) return null as any;
    const text = String(token.raw ?? token.text ?? '').replace(/\n+$/, '');
    return { type: 'rawBlock', content: text ? [{ type: 'text', text }] : [] };
  },
});

/**
 * Inline source kept verbatim as atoms, so saving can never re-escape it:
 *   inline HTML tags and comments · `$…$` / `$$…$$` math (pandoc rules) · HTML entities (`&copy;`, `&#169;`)
 *   · single-tilde `~sub~` (GFM would otherwise turn it into ~~strike~~).
 * Entities display as their character; everything else displays as muted source. Never rendered as HTML.
 */
const RAW_INLINE = new RegExp(
  [
    String.raw`<!--[\s\S]*?-->`,
    String.raw`<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>`,
    String.raw`\$\$[^\n]+?\$\$`,
    String.raw`\$(?![\s$])(?:\\.|[^$\\\n])+?(?<![\s\\])\$(?!\d)`,
    String.raw`&(?:[A-Za-z][A-Za-z0-9]{1,31}|#\d{1,7}|#[xX][0-9A-Fa-f]{1,6});`,
    String.raw`~(?![~\s])[^~\n]*?[^~\s\\]~(?!~)|~[^~\s\\]~(?!~)`,
  ].map((r) => `(?:${r})`).join('|'),
);
const ENTITY = /^&(?:[A-Za-z][A-Za-z0-9]{1,31}|#\d{1,7}|#[xX][0-9A-Fa-f]{1,6});$/;
/** Decode one entity for display. Input is validated by ENTITY, so the parser only ever sees `&name;`. */
function decodeEntity(e: string): string {
  if (typeof DOMParser === 'undefined') return e;
  return new DOMParser().parseFromString(`<!doctype html><body>${e}`, 'text/html').body.textContent || e;
}
export const RawInline = Node.create({
  name: 'rawInline',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes: () => ({ html: { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-raw-inline]', getAttrs: (el) => ({ html: (el as HTMLElement).getAttribute('data-raw-inline') ?? '' }) }],
  renderHTML: ({ node }) => {
    const src = String(node.attrs.html);
    return ENTITY.test(src)
      ? ['span', { class: 'raw-entity', 'data-raw-inline': src, title: src }, decodeEntity(src)]
      : ['span', { class: 'raw-inline', 'data-raw-inline': src }, src];
  },
  markdownTokenName: 'rawInline',
  markdownTokenizer: {
    name: 'rawInline',
    level: 'inline',
    start: (src: string) => src.search(/[<$&~]/),
    tokenize(src: string) {
      if (src.startsWith('~~')) return undefined; // real strikethrough
      const m = new RegExp(`^(?:${RAW_INLINE.source})`).exec(src);
      return m ? { type: 'rawInline', raw: m[0], text: m[0] } : undefined;
    },
  },
  parseMarkdown: (token: any) => ({ type: 'rawInline', attrs: { html: token.raw } }),
  renderMarkdown: (node: any) => node.attrs?.html ?? '',
});
