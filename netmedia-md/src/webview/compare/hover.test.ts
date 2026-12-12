// Deterministic timer and refresh regressions for the compare overlay controller.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mountCompareHover, type HoverTarget } from './hover';

const overlay = () => document.querySelector<HTMLElement>('.md-compare-tooltip');
const pointer = (element: HTMLElement, type: string, relatedTarget?: HTMLElement) =>
  element.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget }));

describe('compare hover', () => {
  let host: HTMLElement;
  let hover: ReturnType<typeof mountCompareHover>;
  const target = (key: string, kind: HoverTarget['kind'] = 'tick') => {
    const element = document.createElement('span');
    host.append(element);
    return { key, element, kind, title: key, open: vi.fn() };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    host = document.createElement('main');
    document.body.append(host);
    hover = mountCompareHover(host);
  });
  afterEach(() => {
    hover.close();
    host.remove();
    vi.useRealTimers();
  });

  it('cancels stale ticks and preserves the tooltip through the gap', () => {
    const left = target('original'), right = target('modified');
    hover.replaceTargets([left, right]);
    pointer(left.element, 'pointerover');
    vi.advanceTimersByTime(100);
    pointer(left.element, 'pointerout', right.element);
    pointer(right.element, 'pointerover', left.element);
    vi.advanceTimersByTime(149);
    expect(overlay()).toBeNull();
    vi.advanceTimersByTime(1);
    const tooltip = overlay();
    expect(tooltip?.textContent).toBe('modified');
    if (!tooltip) throw new Error('Expected tooltip');
    pointer(right.element, 'pointerout');
    vi.advanceTimersByTime(100);
    pointer(tooltip, 'pointerenter');
    vi.advanceTimersByTime(400);
    expect(overlay()).toBe(tooltip);
    pointer(tooltip, 'pointerleave');
    vi.advanceTimersByTime(299);
    expect(overlay()).toBe(tooltip);
    vi.advanceTimersByTime(1);
    expect(overlay()).toBeNull();
  });

  it('preserves a pending or open target through a refresh, but removes a missing target', () => {
    const first = target('stable');
    hover.replaceTargets([first]);
    pointer(first.element, 'pointerover');
    vi.advanceTimersByTime(100);
    first.element.remove();
    const replacement = target('stable');
    replacement.title = 'updated';
    hover.replaceTargets([replacement]);
    vi.advanceTimersByTime(50);
    const tooltip = overlay();
    expect(tooltip?.textContent).toBe('updated');
    hover.updateTitles(() => 'author arrived');
    expect(overlay()).toBe(tooltip);
    expect(tooltip?.textContent).toBe('author arrived');
    hover.replaceTargets([]);
    expect(overlay()).toBeNull();
  });

  it('opens the latest hovered or clicked word and cancels pending hover on click', () => {
    const left = target('left', 'word'), right = target('right', 'word');
    hover.replaceTargets([left, right]);
    pointer(left.element, 'pointerover');
    vi.advanceTimersByTime(100);
    pointer(left.element, 'pointerout', right.element);
    pointer(right.element, 'pointerover', left.element);
    vi.advanceTimersByTime(150);
    expect(left.open).not.toHaveBeenCalled();
    expect(right.open).toHaveBeenCalledTimes(1);
    pointer(left.element, 'pointerover');
    left.element.click();
    vi.advanceTimersByTime(150);
    expect(left.open).toHaveBeenCalledTimes(1);
  });
});
