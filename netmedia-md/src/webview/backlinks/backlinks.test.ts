// Backlink requests wait for the real document and the footer's proximity to the viewport.
import { expect, it, vi } from 'vitest';
import type { HostMessage } from '../../protocol';
import { mountBacklinks } from './backlinks';

const bridge = vi.hoisted(() => ({ listBacklinks: vi.fn(), onHostMessage: vi.fn(), post: vi.fn() }));
vi.mock('../bridge', () => bridge);

it('loads near the footer and defers offscreen focus refreshes, even with no results', async () => {
  const observe = vi.fn();
  let onIntersection: (entries: Pick<IntersectionObserverEntry, 'isIntersecting'>[]) => void = () => {};
  const observer = vi.fn(function (callback: typeof onIntersection) {
    onIntersection = callback;
    return { observe };
  });
  vi.stubGlobal('IntersectionObserver', observer);
  const host = document.createElement('div');
  document.body.append(host);
  bridge.listBacklinks.mockResolvedValue([]);

  try {
    mountBacklinks(host);
    window.dispatchEvent(new Event('focus'));
    expect(bridge.listBacklinks).not.toHaveBeenCalled();
    expect(observe).not.toHaveBeenCalled();

    const onMessage: (message: HostMessage) => void = bridge.onHostMessage.mock.calls[0][0];
    onMessage({ type: 'update', markdown: '# Report', version: 1 });
    expect(observer).toHaveBeenCalledWith(expect.any(Function), { rootMargin: '1000px 0px' });
    expect(observe).toHaveBeenCalledWith(host.firstElementChild);
    expect(host.querySelector('section')?.hidden).toBe(true);

    onIntersection([{ isIntersecting: false }]);
    window.dispatchEvent(new Event('focus'));
    expect(bridge.listBacklinks).not.toHaveBeenCalled();

    onIntersection([{ isIntersecting: true }]);
    onIntersection([{ isIntersecting: true }]);
    expect(bridge.listBacklinks).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    expect(host.querySelector('section')?.hidden).toBe(true);

    onIntersection([{ isIntersecting: false }]);
    window.dispatchEvent(new Event('focus'));
    expect(bridge.listBacklinks).toHaveBeenCalledTimes(1);
    bridge.listBacklinks.mockResolvedValue([{ title: 'From', detail: 'from.md', href: 'from.md', snippet: '' }]);
    onIntersection([{ isIntersecting: true }]);
    await Promise.resolve();
    expect(bridge.listBacklinks).toHaveBeenCalledTimes(2);
    expect(host.querySelector('h2')?.textContent).toBe('Linked from 1 page');
  } finally {
    host.remove();
    vi.unstubAllGlobals();
  }
});
