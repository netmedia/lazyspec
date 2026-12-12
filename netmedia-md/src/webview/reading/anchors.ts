// Capture and relocate a viewport anchor against the rendered top-level Markdown blocks.
import type { Node } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import type { ReadingPosition } from '../../protocol';

function fingerprint(node: Node): number {
  const text = node.type.name + '\n' + node.textBetween(0, Math.min(node.content.size, 96), '\n', '\ufffc');
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

export function visibleBlockIndex(blocks: HTMLCollection, top = 4): number {
  let low = 0;
  let high = blocks.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (blocks[middle].getBoundingClientRect().bottom > top) high = middle;
    else low = middle + 1;
  }
  return Math.min(low, blocks.length - 1);
}

export function captureReadingPosition(view: EditorView): ReadingPosition | undefined {
  const block = visibleBlockIndex(view.dom.children);
  const element = view.dom.children[block];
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
