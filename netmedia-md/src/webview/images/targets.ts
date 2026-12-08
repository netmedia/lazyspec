// One image model over the three node shapes: markdown `image`, a rawInline `<img>`, a rawBlock holding one `<img>`.
// Lookup (targetOf/allTargets/locate) and in-place source edits (setHtml/setAttr) that keep everything else byte-identical.
import type { Transaction, EditorState } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import { parseImgHtml, setImgAttr } from './imgTag';

type Kind = 'md' | 'inline' | 'block';
export interface Target { kind: Kind; pos: number; node: PMNode; src: string; alt: string; title: string | null; width: string | null; height: string | null; html?: string }

export function targetOf(node: PMNode | null | undefined, pos: number): Target | null {
  if (!node) return null;
  const n = node.type.name;
  if (n === 'image') return { kind: 'md', pos, node, src: String(node.attrs.src ?? ''), alt: String(node.attrs.alt ?? ''), title: node.attrs.title ?? null, width: null, height: null };
  const html = n === 'rawInline' ? String(node.attrs.html ?? '') : n === 'rawBlock' ? node.textContent : null;
  const t = html === null ? null : parseImgHtml(html);
  return t ? { kind: n === 'rawInline' ? 'inline' : 'block', pos, node, src: t.src, alt: t.alt, title: t.title, width: t.width, height: t.height, html: html! } : null;
}

export function allTargets(doc: PMNode): Target[] {
  const out: Target[] = [];
  doc.descendants((node, pos) => {
    const t = targetOf(node, pos);
    if (t) out.push(t);
    return true;
  });
  return out;
}

/** The image at `pos` if it still shows `src`, else the first image showing it. */
export function locate(state: EditorState, pos: number, src: string): Target | null {
  const here = pos <= state.doc.content.size ? targetOf(state.doc.nodeAt(pos), pos) : null;
  return here && here.src === src ? here : allTargets(state.doc).find((t) => t.src === src) ?? null;
}

/** Replace a raw image's source string, keeping the node (and a node selection on it). */
export function setHtml(tr: Transaction, t: Target, html: string) {
  if (t.kind === 'inline') tr.setNodeMarkup(t.pos, undefined, { ...t.node.attrs, html });
  else tr.replaceWith(t.pos + 1, t.pos + t.node.nodeSize - 1, tr.doc.type.schema.text(html));
}
export function setAttr(tr: Transaction, t: Target, name: 'alt' | 'src', value: string) {
  if (t.kind === 'md') tr.setNodeMarkup(t.pos, undefined, { ...t.node.attrs, [name]: value });
  else setHtml(tr, t, setImgAttr(t.html!, name, value));
}
