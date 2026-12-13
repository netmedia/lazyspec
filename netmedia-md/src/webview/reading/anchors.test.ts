// Viewport queries retain document order across overlapping cells and the last-block reading fallback.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { captureReadingPosition, VisibleParagraphs, visibleBlockIndex } from './anchors';

it('keeps the first intersecting paragraph in DOM order as cells enter, leave and reenter', () => {
  const root = document.createElement('div');
  const nodes = Array.from({ length: 31 }, () => root.appendChild(document.createElement('p')));
  const visible = new VisibleParagraphs();
  const expected = new Set<HTMLElement>();
  for (let i = 0; i < nodes.length * 3; i++) {
    const node = nodes[(i * 13) % nodes.length];
    const inside = i % 3 !== 0;
    visible.set(node, inside);
    visible.set(node, inside);
    if (inside) expected.add(node);
    else expected.delete(node);
    expect(visible.first).toBe(nodes.find(p => expected.has(p)) ?? null);
  }
  for (const p of nodes) visible.set(p, false);
  expect(visible.first).toBeNull();
});

it('reports the end sentinel for sync but saves the last block and offset below the editor', () => {
  const editor = new Editor({ element: document.createElement('div'), extensions: extensions(), content: '<p>A</p><p>B</p>' });
  try {
    const { children } = editor.view.dom;
    vi.spyOn(children[0], 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -30, 200, 10));
    vi.spyOn(children[1], 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -10, 200, 14));
    expect(visibleBlockIndex(children)).toBe(2);
    expect(captureReadingPosition(editor.view)).toMatchObject({ block: 1, offset: 10 });
    expect(visibleBlockIndex(document.createElement('div').children)).toBe(0);
  } finally {
    editor.destroy();
  }
});
