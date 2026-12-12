// Render the shared minimal text/line diff without changing source markup.
import { el } from '../menus/popup';
import { textDiffRanges } from '../changes/words';

type Range = { from: number; to: number };
type Part = { node: Text | Element; from: number; to: number; context: string };
const atomic = new Set(['BR', 'HR', 'IMG', 'INPUT']);
const attributes = ['href', 'src', 'alt', 'title', 'width', 'height', 'align', 'data-lang'];

function content(root: HTMLElement, imageBase: string) {
  const parts: Part[] = [];
  const chunks: string[] = [];
  let offset = 0;
  const append = (node: Text | Element, text: string, context: string) => {
    chunks.push(text);
    parts.push({ node, from: offset, to: offset + text.length, context });
    offset += text.length;
  };
  const walk = (node: Node, context: string) => {
    if (node instanceof Text) { append(node, node.data, context); return; }
    if (!(node instanceof Element)) return;
    const attrs = attributes.map(name => {
      const value = node.getAttribute(name);
      return name === 'src' && imageBase && value?.startsWith(imageBase) ? value.slice(imageBase.length) : value;
    });
    const next = context + JSON.stringify([node.tagName, attrs, node instanceof HTMLInputElement ? node.checked : null]);
    if (atomic.has(node.tagName)) { append(node, node.tagName === 'BR' ? '\n' : '\ufffc', next); return; }
    for (const child of node.childNodes) walk(child, next);
  };
  walk(root, '');
  return { text: chunks.join(''), parts };
}

function highlight(parts: Part[], ranges: Range[], className: string) {
  let marked = false, index = 0;
  for (const { node, from, to } of parts) {
    while (index < ranges.length && ranges[index].to <= from) index++;
    const spans: Range[] = [];
    for (let i = index; i < ranges.length && ranges[i].from < to; i++) {
      const start = Math.max(from, ranges[i].from) - from, end = Math.min(to, ranges[i].to) - from;
      if (start < end) spans.push({ from: start, to: end });
    }
    if (!spans.length) continue;
    marked = true;
    if (node instanceof Element) { node.classList.add(className, 'md-compare-element'); continue; }
    const fragment = document.createDocumentFragment();
    let position = 0;
    for (const span of spans) {
      fragment.append(node.data.slice(position, span.from), el('mark', className, node.data.slice(span.from, span.to)));
      position = span.to;
    }
    fragment.append(node.data.slice(position));
    node.replaceWith(fragment);
  }
  return marked;
}

export function emphasizeChanges(original: HTMLElement, modified: HTMLElement, originalBase: string, modifiedBase: string): boolean {
  const a = content(original, originalBase), b = content(modified, modifiedBase);
  let left: Range[], right: Range[];
  if (a.text !== b.text) {
    const diff = textDiffRanges(a.text, b.text, 0, original.tagName === 'PRE' && modified.tagName === 'PRE');
    left = diff.baseRanges; right = diff.inserted;
  } else {
    // Identical text can still have changed markup, link targets or atomic elements.
    left = []; right = [];
    let i = 0, j = 0;
    while (i < a.parts.length && j < b.parts.length) {
      const old = a.parts[i], fresh = b.parts[j];
      const from = Math.max(old.from, fresh.from), to = Math.min(old.to, fresh.to);
      if (from < to && old.context !== fresh.context) {
        left.push({ from, to }); right.push({ from, to });
      }
      if (old.to <= fresh.to) i++;
      if (fresh.to <= old.to) j++;
    }
  }
  const removed = highlight(a.parts, left, 'md-compare-word-deleted');
  return highlight(b.parts, right, 'md-compare-word-added') || removed;
}
