// Guide comment directives (`<!-- child: slug -->`, `<!-- children -->`, `<!-- more -->`) as compact, non-editable block atoms.
// The exact source line is kept in `src` and written back unchanged; any other comment stays a rawBlock.
import { Node } from '@tiptap/core';
import type { PageRef } from '../../../protocol';

const LINE = /^ {0,3}<!--\s*(?:child:\s*([a-z0-9][a-z0-9-]*)|(children)|(more))\s*-->[ \t]*(?:\n|$)/;
const START = /(^|\n) {0,3}<!--\s*(?:child:|children\s*-->|more\s*-->)/;

type Pages = () => Promise<PageRef[]>;
let source: Pages | undefined;
let cache: Promise<PageRef[]> | undefined;
/** The webview wires its page list here (kept out of the schema so tests need no host). */
export function setDirectivePages(fn: Pages) { source = fn; cache = undefined; }
const pages = () => (cache ??= source ? source().catch(() => []) : Promise.resolve([]));

/** Display model of one directive source line. */
export function directiveInfo(src: string): { kind: 'child' | 'children' | 'more'; slug: string } | undefined {
  const m = LINE.exec(src.trim() + '\n');
  return m ? { kind: m[1] ? 'child' : m[2] ? 'children' : 'more', slug: m[1] ?? '' } : undefined;
}

/** Page title for a slug: the page whose file name is the slug (a folder index counts as its folder). */
export function titleForSlug(list: PageRef[], slug: string): string | undefined {
  const file = (p: PageRef) => p.detail.replace(/\.(md|markdown)$/i, '').split('/');
  const hit = list.find((p) => file(p).pop() === slug) ?? list.find((p) => { const f = file(p); return f.pop() === 'index' && f.pop() === slug; });
  return hit?.title;
}

/** Reading-view sections handed in by the host (`data-md-child-previews` on the mount root: JSON `{slug: {html, href}}`). */
function preview(slug: string): { html: string; href: string; lead: boolean } | undefined {
  try {
    const all = JSON.parse(document.body?.dataset.mdChildPreviews ?? '{}');
    const one = all?.[slug];
    return one && typeof one.html === 'string' ? { html: one.html, href: typeof one.href === 'string' ? one.href : '', lead: one.lead === true } : undefined;
  } catch { return undefined; }
}

const KEEP = new Set(['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'P', 'UL', 'OL', 'LI', 'A', 'STRONG', 'EM', 'CODE', 'SPAN', 'DIV', 'SMALL', 'FIGURE', 'FIGCAPTION', 'IMG']);
const DROP = new Set(['SCRIPT', 'STYLE', 'FORM', 'INPUT', 'IFRAME', 'OBJECT', 'EMBED', 'BUTTON', 'SELECT', 'TEXTAREA', 'SVG', 'MATH', 'LINK', 'META', 'BASE', 'TEMPLATE', 'NOSCRIPT', 'FRAME', 'FRAMESET', 'APPLET']);

function safeUrl(value: string, kind: 'href' | 'src'): boolean {
  const v = value.trim();
  if (kind === 'href' && v.startsWith('#')) return true;
  try {
    const u = new URL(v, location.href);
    return kind === 'src' ? u.origin === location.origin : u.protocol === 'http:' || u.protocol === 'https:';
  } catch { return false; }
}

/** Reading-view markup from the host is untrusted: keep an allowlist of elements and attributes, drop everything else (scripts, forms, handlers, styles, ids, names). */
export function sanitizePreviewHtml(html: string): DocumentFragment {
  const tpl = document.createElement('template');
  tpl.innerHTML = html;
  const walk = (parent: ParentNode) => {
    for (const node of Array.from(parent.childNodes)) {
      if (node.nodeType === 3) continue;
      if (node.nodeType !== 1) { node.remove(); continue; }
      const el = node as Element;
      const tag = el.tagName.toUpperCase();
      if (DROP.has(tag)) { el.remove(); continue; }
      walk(el);
      if (!KEEP.has(tag)) { el.replaceWith(...Array.from(el.childNodes)); continue; }
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const ok = name === 'class' || name === 'alt' && tag === 'IMG'
          || name === 'href' && tag === 'A' && safeUrl(attr.value, 'href')
          || name === 'src' && tag === 'IMG' && safeUrl(attr.value, 'src');
        if (!ok) el.removeAttribute(attr.name);
      }
    }
  };
  walk(tpl.content);
  return tpl.content;
}

function paint(el: HTMLElement, src: string) {
  const info = directiveInfo(src);
  if (!info) return;
  el.className = 'md-directive md-directive-' + info.kind;
  el.dataset.directive = info.kind;
  el.replaceChildren();
  const label = document.createElement('span');
  label.className = 'md-directive-label';
  const title = document.createElement('span');
  title.className = 'md-directive-title';
  const shown = info.kind === 'child' ? preview(info.slug) : undefined;
  if (shown) {
    // The reading view's own markup and layout, read-only: inert (no focus, no links), no ids, no inline-edit hooks.
    el.classList.add('md-directive-preview');
    if (shown.lead) el.classList.add('md-directive-lead'); // its label belongs to the Short answer box above
    const body = document.createElement('div');
    body.className = 'md-directive-body';
    body.setAttribute('inert', '');
    body.append(sanitizePreviewHtml(shown.html));
    label.textContent = 'Child page';
    el.append(body, label);
    if (shown.href) {
      const open = document.createElement('a');
      open.className = 'md-directive-open';
      open.textContent = 'Open';
      open.href = shown.href;
      open.target = '_blank';
      open.rel = 'noopener';
      el.append(open);
    }
    return;
  }
  if (info.kind === 'child') {
    label.textContent = 'Child page';
    title.textContent = info.slug;
    void pages().then((list) => { title.textContent = titleForSlug(list, info.slug) ?? info.slug; });
  } else {
    label.textContent = info.kind === 'children' ? 'Child pages list' : 'Read more break';
  }
  el.append(label, ...(info.kind === 'child' ? [title] : []));
}

export const CommentDirective = Node.create({
  name: 'commentDirective',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes: () => ({ src: { default: '' } }),
  parseHTML: () => [{ tag: 'div[data-directive-src]', getAttrs: (el) => ({ src: (el as HTMLElement).getAttribute('data-directive-src') ?? '' }) }],
  renderHTML: ({ node }) => ['div', { class: 'md-directive', 'data-directive-src': String(node.attrs.src), contenteditable: 'false' }],
  addNodeView: () => ({ node }) => {
    const dom = document.createElement('div');
    dom.contentEditable = 'false';
    dom.dataset.directiveSrc = String(node.attrs.src);
    paint(dom, String(node.attrs.src));
    return {
      dom,
      update: (next) => {
        if (next.type !== node.type) return false;
        if (next.attrs.src !== dom.dataset.directiveSrc) { dom.dataset.directiveSrc = String(next.attrs.src); paint(dom, String(next.attrs.src)); }
        return true;
      },
    };
  },
  markdownTokenName: 'commentDirective',
  markdownTokenizer: {
    name: 'commentDirective',
    level: 'block',
    start: (src: string) => { const m = START.exec(src); return m ? m.index + (m[1] ? 1 : 0) : -1; },
    tokenize(src: string) {
      const m = LINE.exec(src);
      return m ? { type: 'commentDirective', raw: m[0], text: m[0].replace(/\n+$/, '') } : undefined;
    },
  },
  parseMarkdown: (token: any) => ({ type: 'commentDirective', attrs: { src: String(token.text ?? token.raw ?? '').replace(/\n+$/, '') } }),
  renderMarkdown: (node: any) => String(node.attrs?.src ?? ''),
});
