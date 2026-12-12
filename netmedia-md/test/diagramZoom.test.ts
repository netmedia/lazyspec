// Zoom leaves the diagram source untouched and anchors accepted input to the current viewport.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DiagramZoom } from '../src/webview/preview/diagramZoom';

afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

function harness() {
  const viewport = document.createElement('div');
  const artwork = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  document.body.append(viewport);
  viewport.append(artwork);
  Object.defineProperty(artwork, 'viewBox', { value: { baseVal: { width: 400 } } });
  let width = 400;
  vi.spyOn(artwork, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 0, width, width / 2));
  vi.spyOn(viewport, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200));
  const size = vi.fn((scale: number | null) => { width = 400 * (scale ?? 1); });
  const pan = vi.fn<(dx: number, dy: number) => void>();
  const zoom = new DiagramZoom({ viewport, artwork: () => artwork, size, pan });
  return { viewport, zoom, size, pan };
}

describe('diagram zoom', () => {
  it('shares scale across controls, resets with 0, and leaves workbench shortcuts alone', () => {
    const { viewport, zoom, size } = harness();
    const first = zoom.controls();
    const second = zoom.controls();
    first.querySelector<HTMLButtonElement>('[aria-label="Zoom in"]')!.click();
    expect(size).toHaveBeenLastCalledWith(1.25);
    expect(first.querySelector('output')?.textContent).toBe('125%');
    expect(second.querySelector('output')?.textContent).toBe('125%');
    const global = new KeyboardEvent('keydown', { key: '=', metaKey: true, cancelable: true });
    viewport.dispatchEvent(global);
    expect(global.defaultPrevented).toBe(false);
    const fit = new KeyboardEvent('keydown', { key: '0', cancelable: true });
    viewport.dispatchEvent(fit);
    expect(fit.defaultPrevented).toBe(true);
    expect(size).toHaveBeenLastCalledWith(null);
    zoom.destroy();
  });

  it('coalesces modified wheel zoom, pans back to the pointer and leaves normal scroll alone', () => {
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
    const { viewport, zoom, size, pan } = harness();
    const wheel = (ctrlKey: boolean) => new WheelEvent('wheel', {
      ctrlKey, deltaY: -30, clientX: 100, clientY: 50, cancelable: true,
    });
    const scroll = wheel(false);
    const pinch = wheel(true);
    viewport.dispatchEvent(scroll);
    viewport.dispatchEvent(pinch);
    viewport.dispatchEvent(wheel(true));
    expect(scroll.defaultPrevented).toBe(false);
    expect(pinch.defaultPrevented).toBe(true);
    expect(size).not.toHaveBeenCalled();
    vi.advanceTimersToNextFrame();
    expect(size).toHaveBeenCalledTimes(1);
    const offset = Math.exp(60 / 240) - 1;
    const [dx, dy] = pan.mock.calls[0];
    expect(dx).toBeCloseTo(100 * offset);
    expect(dy).toBeCloseTo(50 * offset);
    zoom.destroy();
  });
});
