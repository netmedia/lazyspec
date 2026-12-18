// Reuse measured geometry for edits to a plain paragraph that kept its size and position.
import type { Leaf } from './geometry';
import type { DocLayout } from './measure';

export interface ChangedBand { top: number; bottom: number }

export class ParagraphMeasurements {
  private entries = new WeakMap<Element, Leaf>();

  remember(element: Element, leaf: Leaf) {
    if (leaf.kind === 'text' && element.tagName === 'P' && element.childNodes.length === 1 &&
      element.firstChild?.nodeType === Node.TEXT_NODE) this.entries.set(element, leaf);
  }

  update(paragraphs: Set<Element>, root: HTMLElement, layout: DocLayout) {
    let top = Infinity, bottom = -Infinity;
    if (!paragraphs.size || layout.scrollHeight !== document.documentElement.scrollHeight) return undefined;
    const column = root.getBoundingClientRect();
    for (const paragraph of paragraphs) {
      const leaf = this.entries.get(paragraph);
      const text = paragraph.textContent ?? '';
      if (!leaf || !text.trim() || !root.contains(paragraph) || paragraph.childNodes.length !== 1 ||
        paragraph.firstChild?.nodeType !== Node.TEXT_NODE) return undefined;
      const rect = paragraph.getBoundingClientRect();
      if (rect.height !== leaf.height || rect.width !== leaf.width || rect.left - column.left !== leaf.left ||
        rect.top + window.scrollY !== leaf.top) return undefined;
      top = Math.min(top, leaf.top);
      bottom = Math.max(bottom, leaf.top + leaf.height);
    }
    for (const paragraph of paragraphs) this.entries.get(paragraph)!.text = paragraph.textContent!;
    return { top, bottom };
  }
}
