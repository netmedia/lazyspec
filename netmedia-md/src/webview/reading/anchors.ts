// Capture and relocate a viewport anchor against the rendered top-level Markdown blocks.
import type { Node as MarkdownNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import type { ReadingPosition } from '../../protocol';

/** A min-heap in DOM order. Each intersection change costs O(log visible paragraphs), even for a wide table. */
export class VisibleParagraphs {
  private readonly heap: HTMLElement[] = [];
  private readonly slots = new Map<HTMLElement, number>();

  get first(): HTMLElement | null { return this.heap[0] ?? null; }

  set(node: HTMLElement, visible: boolean) {
    const slot = this.slots.get(node);
    if (visible === (slot !== undefined)) return;
    let i = slot ?? this.heap.length;
    if (visible) this.heap.push(node);
    else {
      this.slots.delete(node);
      node = this.heap.pop()!;
      if (i === this.heap.length) return;
    }
    // Fill the vacant slot with the new or last node, repairing the path to its final slot.
    while (i > 0) {
      const parent = (i - 1) >>> 1;
      if (!this.before(node, this.heap[parent])) break;
      this.place(i, this.heap[parent]);
      i = parent;
    }
    while (2 * i + 1 < this.heap.length) {
      let child = 2 * i + 1;
      if (child + 1 < this.heap.length && this.before(this.heap[child + 1], this.heap[child])) child++;
      if (!this.before(this.heap[child], node)) break;
      this.place(i, this.heap[child]);
      i = child;
    }
    this.place(i, node);
  }

  private place(i: number, node: HTMLElement) {
    this.heap[i] = node;
    this.slots.set(node, i);
  }

  private before(a: HTMLElement, b: HTMLElement) {
    return !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
  }
}

/** Use the browser's completed layout for scroll focus, including overlapping cells and collapsed lists. */
export function observeVisibleParagraphs(root: HTMLElement, top: number, changed: () => void) {
  if (typeof IntersectionObserver === 'undefined') return;
  const visible = new VisibleParagraphs();
  const options = {
    // Reading focus follows vertical bounds even when a wide table is horizontally clipped.
    rootMargin: `-${top}px 1000000px 0px`,
    scrollMargin: '0px 1000000px',
    threshold: [0, 1e-10], // Distinguish edge contact from a positive intersection.
  };
  const observer = new IntersectionObserver(entries => {
    const previous = visible.first;
    for (const entry of entries) {
      const p = entry.target as HTMLElement;
      visible.set(p, entry.isIntersecting && entry.intersectionRect.height > 0 && root.contains(p));
    }
    if (visible.first !== previous) changed();
  }, options);
  const enroll = (p: HTMLElement) => observer.observe(p);
  const remove = (p: HTMLElement) => {
    observer.unobserve(p);
    visible.set(p, false);
  };
  const walk = (nodes: NodeList, visit: (p: HTMLElement) => void) => {
    for (const node of nodes) {
      if (!(node instanceof Element)) continue;
      if (node instanceof HTMLParagraphElement) visit(node);
      else node.querySelectorAll('p').forEach(visit);
    }
  };
  root.querySelectorAll('p').forEach(enroll);
  const mutations = new MutationObserver(records => {
    const previous = visible.first;
    for (const record of records) {
      walk(record.removedNodes, remove);
      walk(record.addedNodes, enroll);
    }
    if (visible.first !== previous) changed();
  });
  mutations.observe(root, { subtree: true, childList: true });
  return {
    first: () => visible.first,
    disconnect() { mutations.disconnect(); observer.disconnect(); },
  };
}

function fingerprint(node: MarkdownNode): number {
  const text = node.type.name + '\n' + node.textBetween(0, Math.min(node.content.size, 96), '\n', '\ufffc');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

/** Lower bound in page order. A result equal to length means the viewport is past the editor. */
export function visibleBlockIndex(blocks: HTMLCollection, top = 4): number {
  let low = 0;
  let high = blocks.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (blocks[middle].getBoundingClientRect().bottom > top) high = middle;
    else low = middle + 1;
  }
  return low;
}

export function captureReadingPosition(view: EditorView): ReadingPosition | undefined {
  const blocks = view.dom.children;
  const block = Math.min(visibleBlockIndex(blocks), blocks.length - 1);
  const element = blocks[block];
  const node = view.state.doc.maybeChild(block);
  if (!node || !element) return;
  return { block, fingerprint: fingerprint(node), offset: Math.round(-element.getBoundingClientRect().top) };
}

export function revealReadingPosition(view: EditorView, position: ReadingPosition): Element | undefined {
  const { doc } = view.state;
  let index = Math.min(position.block, doc.childCount - 1);
  const candidate = doc.maybeChild(index);
  if (candidate && fingerprint(candidate) !== position.fingerprint) {
    let distance = Infinity;
    doc.forEach((node, _pos, i) => {
      const gap = Math.abs(i - position.block);
      if (gap < distance && fingerprint(node) === position.fingerprint) { index = i; distance = gap; }
    });
  }
  const block = view.dom.children[index];
  if (!block) return;
  const bounds = block.getBoundingClientRect();
  const offset = Math.min(position.offset, Math.max(0, bounds.height - 1));
  window.scrollBy({ top: bounds.top + offset, behavior: 'instant' });
  return block;
}

/** Call before a Find, Outline or in-page anchor scrolls. A reader keeps the original place across multiple jumps. */
export function rememberReadingJump(view: EditorView): void {
  view.dom.dispatchEvent(new Event('md-reading-jump'));
}
