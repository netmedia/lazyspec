// DOM landmark geometry, including wrapped matches, folded content and split ghost anchors.
import { expect, it, vi } from 'vitest';
import type { EditorView } from '@tiptap/pm/view';
import { measureMarkers, measureSelection } from './measureMarkers';
import { diagramSourceLabel, firstLabelLine } from './artworkLabels';

const rectList = (...rects: DOMRect[]): DOMRectList => Object.assign(rects, { item: (i: number) => rects[i] ?? null });

it('gathers wrapped find hits and one dot per note or broken link', () => {
  const root = document.createElement('div');
  root.innerHTML = `
    <span class="md-find-hit md-find-current">wrapped hit</span>
    <span class="md-ghost-range" data-md-ghost-anchor="note1">note</span>
    <em><span class="md-ghost-range" data-md-ghost-anchor="note1">continued</span></em>
    <a class="md-link-broken"><strong class="md-link-broken">bad link</strong></a>
    <div class="md-details" data-collapsed><div class="md-details-main">
      <p class="md-details-summary">Collapsed</p>
      <p class="md-find-hit">hidden hit</p>
    </div></div>
    <div class="md-preview-block"><pre><span class="md-find-hit">hidden diagram source</span></pre></div>`;
  root.querySelector('.md-details-summary')!.getBoundingClientRect = () => new DOMRect(100, 100, 180, 18);
  root.querySelector('.md-preview-block')!.getBoundingClientRect = () => new DOMRect(100, 125, 180, 60);
  const fragments = root.querySelectorAll('.md-find-current, .md-ghost-range, .md-link-broken');
  fragments.forEach((el, i) => { el.getClientRects = () => rectList(new DOMRect(120, 10 + i * 15, 50, 16)); });
  fragments[0].getClientRects = () => rectList(new DOMRect(120, 10, 50, 16), new DOMRect(100, 28, 20, 16));
  const measured = measureMarkers(root, {
    inColumn: r => r.width > 0 && r.height > 0,
    page: r => ({ top: r.top + 200, left: r.left - 100, width: r.width, height: r.height }),
  }, [{ top: 310, left: 10, width: 120, height: 40 }]);
  expect(measured.map(({ kind, top, left }) => [kind, top, left])).toEqual([
    ['current', 210, 20], ['note', 225, 20], ['current', 228, 0],
    ['broken', 255, 20], ['find', 300, 0], ['broken', 310, 10], ['find', 325, 0],
  ]);
});

it('uses the head of a backwards selection and keeps its visual fragments', () => {
  const root = document.createElement('div');
  root.textContent = 'Text';
  const coordsAtPos = vi.fn(() => ({ top: 30, bottom: 46, left: 120, right: 120 }));
  const measure = vi.fn(() => rectList(new DOMRect(120, 30, 20, 16), new DOMRect(0, 0, 0, 0)));
  const createRange = document.createRange.bind(document);
  const spy = vi.spyOn(document, 'createRange').mockImplementation(() => Object.assign(createRange(), { getClientRects: measure }));
  const view = { dom: root, state: { selection: { head: 1, anchor: 4, empty: false, ranges: [{ $from: { pos: 1 }, $to: { pos: 4 } }] } },
    coordsAtPos, domAtPos: (pos: number) => ({ node: root.firstChild, offset: pos - 1 }) } as unknown as EditorView;
  try {
    expect(measureSelection(view, 100, 50)).toEqual({
      caret: { top: 80, left: 20, width: 0, height: 16 },
      ranges: [{ top: 80, left: 20, width: 20, height: 16 }],
    });
    expect(coordsAtPos).toHaveBeenCalledWith(1, 1);
  } finally { spy.mockRestore(); }
});

it('prefers a Mermaid title and otherwise uses the first node label', () => {
  expect(diagramSourceLabel('---\ntitle: |-\n  Checkout flow\n  More detail\n---\nflowchart LR\nA-->B')).toBe('Checkout flow');
  expect(diagramSourceLabel('flowchart TD\nA["Cart<br>and payment"] --> B[Order]')).toBe('Cart');
  expect(firstLabelLine('  Missing screenshot\nsecond line')).toBe('Missing screenshot');
});
