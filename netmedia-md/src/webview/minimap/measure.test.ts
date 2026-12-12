import { describe, expect, it, vi } from 'vitest';
import { measureDocument } from './measure';

describe('diagram measurement', () => {
  it('reserves the measured block while lazy and finds the rendered SVG when it arrives', () => {
    const root = document.createElement('div');
    const block = document.createElement('div');
    const surface = document.createElement('div');
    const artwork = document.createElement('div');
    block.className = 'md-mermaid-block';
    surface.className = 'md-preview-surface';
    artwork.className = 'md-preview-artwork';
    root.append(block);
    block.append(surface);
    surface.append(artwork);
    root.getBoundingClientRect = () => new DOMRect(100, 0, 500, 500);
    block.getBoundingClientRect = () => new DOMRect(100, 50, 500, 40);
    surface.getBoundingClientRect = () => new DOMRect(100, 80, 500, 0);
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    try {
      expect(measureDocument(root).diagrams).toEqual([
        { top: 50, left: 0, width: 500, height: 40, kind: 'box', svg: null },
      ]);
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      artwork.append(svg);
      surface.getBoundingClientRect = () => new DOMRect(80, 80, 540, 200);
      expect(measureDocument(root).diagrams).toEqual([
        { top: 80, left: -20, width: 540, height: 200, kind: 'box', svg },
      ]);
    } finally {
      canvas.mockRestore();
    }
  });
});
