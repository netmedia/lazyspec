// Confirm sliced geometry remains in page coordinates and ordinary typing reuses that geometry.
import { afterEach, expect, it, vi } from 'vitest';
import { measureDocument, measureDocumentSteps } from './measure';
import { ParagraphMeasurements } from './textEdits';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('can pause before reading any layout and scroll between steps without moving the final landmarks', () => {
  const root = document.createElement('main');
  root.innerHTML = '<h1>One</h1><p>First</p><p>Second</p><h2>Two</h2>';
  let scroll = 0;
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scroll);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const bounds = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function(this: Element) {
    const index = Array.prototype.indexOf.call(root.children, this) as number;
    return new DOMRect(10, Math.max(0, index) * 25 - scroll, 300, 20);
  });
  const steps = measureDocumentSteps(root);
  expect(bounds).not.toHaveBeenCalled();
  let current = steps.next();
  while (!current.done) {
    scroll += 9;
    current = steps.next();
  }
  scroll = 0;
  expect(current.value).toEqual(measureDocument(root));
});

it('patches a stable paragraph and requests a fresh measurement after line wrapping', () => {
  const root = document.createElement('main');
  root.innerHTML = '<p>Text</p><p>Unchanged</p>';
  const entries = new ParagraphMeasurements();
  const bounds = new DOMRect(0, 0, 300, 20);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(bounds);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const steps = measureDocumentSteps(root, entries);
  let result = steps.next();
  while (!result.done) result = steps.next();
  const paragraph = root.firstElementChild!;
  paragraph.firstChild!.nodeValue = 'Revised';
  const other = vi.fn(() => bounds);
  root.lastElementChild!.getBoundingClientRect = other;
  expect(entries.update(new Set([paragraph]), root, result.value)).toEqual({ top: 0, bottom: 20 });
  expect(result.value.leaves.map(leaf => leaf.text)).toEqual(['Revised', 'Unchanged']);
  expect(other).not.toHaveBeenCalled();
  paragraph.getBoundingClientRect = () => new DOMRect(0, 0, 300, 40);
  expect(entries.update(new Set([paragraph]), root, result.value)).toBeUndefined();
});
