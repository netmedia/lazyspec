import { describe, expect, it, vi } from 'vitest';
import { createThumbnails } from './thumbnail';

describe('diagram thumbnails', () => {
  it('waits for the image and ignores stale decodes after a drawing changes', () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    Object.defineProperty(svg, 'viewBox', { value: { baseVal: { width: 400, height: 200 } } });
    const images: HTMLImageElement[] = [];
    const ImageMock = class {
      constructor() {
        const image = document.createElement('img');
        images.push(image);
        return image;
      }
    };
    vi.stubGlobal('Image', ImageMock);
    try {
      const ready = vi.fn();
      const thumbnail = createThumbnails(ready);
      const first = thumbnail(svg);
      expect(first?.image).toBeUndefined();
      expect(thumbnail(svg)).toBe(first);
      svg.setAttribute('fill', 'red');
      const next = thumbnail(svg);
      expect(next).not.toBe(first);
      images[0].dispatchEvent(new Event('load'));
      expect(ready).not.toHaveBeenCalled();
      images[1].dispatchEvent(new Event('load'));
      expect(ready).toHaveBeenCalledOnce();
      expect(thumbnail(svg)?.image).toBe(images[1]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

function drawing(width = 400, height = 200): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  Object.defineProperty(svg, 'viewBox', { value: { baseVal: { width, height } } });
  return svg;
}

describe('thumbnail cache bounds', () => {
  it('serializes only on cache misses, size changes and theme changes', () => {
    const serialize = vi.spyOn(XMLSerializer.prototype, 'serializeToString');
    try {
      const lookup = createThumbnails(vi.fn());
      const svg = drawing(4000, 2000);
      const first = lookup(svg, 'small');
      for (let i = 0; i < 10; i++) expect(lookup(svg, 'small')).toBe(first);
      expect(serialize).toHaveBeenCalledTimes(1);
      const copy = serialize.mock.calls[0][0] as SVGSVGElement;
      expect(copy.getAttribute('width')).toBe('512');
      expect(copy.getAttribute('height')).toBe('256');
      expect(lookup(svg, 'large')).not.toBe(first);
      lookup.beginFrame();
      lookup.invalidateTheme();
      const themed = lookup(svg, 'large');
      expect(serialize).toHaveBeenCalledTimes(3);
      expect(lookup(svg, 'large')).toBe(themed);
    } finally {
      serialize.mockRestore();
    }
  });

  it('caches neutral placeholders for oversized SVGs without serializing', () => {
    const serialize = vi.spyOn(XMLSerializer.prototype, 'serializeToString');
    try {
      const lookup = createThumbnails(vi.fn());
      const svg = drawing();
      svg.setAttribute('data-large', 'x'.repeat(260_000));
      const first = lookup(svg);
      expect(first?.aspect).toBe(2);
      expect(first?.image).toBeUndefined();
      expect(lookup(svg)).toBe(first);
      expect(serialize).not.toHaveBeenCalled();
      svg.removeAttribute('data-large');
      expect(lookup(svg)).not.toBe(first);
      expect(serialize).toHaveBeenCalledOnce();
    } finally {
      serialize.mockRestore();
    }
  });

  it('defers excess cache misses until the next frame', async () => {
    const ready = vi.fn();
    const lookup = createThumbnails(ready);
    const svgs = Array.from({ length: 4 }, () => drawing());
    expect(lookup(svgs[0])).toBeDefined();
    expect(lookup(svgs[1])).toBeDefined();
    expect(lookup(svgs[2])).toBeUndefined();
    expect(lookup(svgs[3])).toBeUndefined();
    await Promise.resolve();
    expect(ready).toHaveBeenCalledOnce();
    lookup.beginFrame();
    expect(lookup(svgs[0])).toBeDefined();
    expect(lookup(svgs[2])).toBeDefined();
    expect(lookup(svgs[3])).toBeDefined();
  });
});

it('invalidates a cached SVG when a descendant changes in place', async () => {
  const svg = drawing();
  const label = document.createElementNS(svg.namespaceURI, 'text');
  label.textContent = 'before';
  svg.append(label);
  const ready = vi.fn();
  const lookup = createThumbnails(ready);
  const first = lookup(svg);
  label.textContent = 'after';
  await Promise.resolve();
  expect(ready).toHaveBeenCalledOnce();
  expect(lookup(svg)).not.toBe(first);
});

it('skips diagrams with excessive node counts before cloning', () => {
  const svg = drawing();
  const group = document.createElementNS(svg.namespaceURI, 'g');
  for (let i = 0; i < 4000; i++) group.append(document.createElementNS(svg.namespaceURI, 'path'));
  svg.append(group);
  const clone = vi.spyOn(svg, 'cloneNode');
  const lookup = createThumbnails(vi.fn());
  expect(lookup(svg)?.image).toBeUndefined();
  expect(clone).not.toHaveBeenCalled();
});
