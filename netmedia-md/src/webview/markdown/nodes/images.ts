// Markdown image node: reference-style `![alt][label]` kept, its own link mark serialized, and the display-only
// src resolution (relative path → webview URI; the markdown keeps the raw path).
import { mergeAttributes } from '@tiptap/core';
import Image from '@tiptap/extension-image';
import { keepsRef, linkTail, matchRef, refAttrs, refTail } from './links';

let imageBase = '';
let imageResolver: ((src: string) => string) | undefined;
export function setImageResolver(resolve: (src: string) => string) {
  imageResolver = resolve;
}
/** Display-only: relative image src → webview URI. The markdown keeps the raw path. */
export function setImageBase(base: string) {
  imageBase = base.endsWith('/') || !base ? base : base + '/';
}
export const resolveSrc = (src: string) => imageResolver?.(src) ?? (!imageBase || /^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(src) ? src : imageBase + src.replace(/^\.\//, ''));

/** Image that serializes its own link mark (the serializer skips marks on atoms). */
export const ImageLinked = Image.extend({
  addAttributes() {
    return { ...this.parent?.(), ...refAttrs };
  },
  markdownTokenizer: {
    name: 'refImage',
    level: 'inline',
    start: (src: string) => src.indexOf('!['),
    tokenize(src: string) {
      if (!src.startsWith('!')) return undefined;
      const r = matchRef(src.slice(1));
      return r ? { type: 'image', raw: '!' + r.raw, text: r.text, href: r.def.href, title: r.def.title, ref: r.label, refStyle: r.style } : undefined;
    },
  },
  parseMarkdown: (token: any, h: any) =>
    h.createNode('image', { src: token.href, title: token.title || null, alt: token.text, ref: token.ref ?? null, refStyle: token.refStyle ?? null }),
  renderHTML: ({ HTMLAttributes }) => ['img', mergeAttributes(HTMLAttributes, { src: resolveSrc(String(HTMLAttributes.src ?? '')) })],
  renderMarkdown(node: any) {
    const a = node.attrs ?? {};
    const img = keepsRef(a, a.src ?? '') ? '!' + refTail(a.alt ?? '', a) : `![${a.alt ?? ''}]${linkTail(a.src ?? '', a.title)}`;
    const link = (node.marks ?? []).find((m: any) => m.type === 'link');
    return link ? `[${img}]${linkTail(link.attrs.href, link.attrs.title)}` : img;
  },
});
