// Render scheduling for many rendered blocks (mermaid diagrams): blocks near the viewport (within MARGIN) render first; the
// rest render one per idle moment, so a long document is usable at once and still gets every drawing. Each render is a
// long main-thread task, so spreading them keeps scrolling and typing smooth. Without IntersectionObserver (tests, old
// engines) `on` is false and callers render immediately, as before.

export interface Revealable { dom: Element; reveal(): void }

const MARGIN = '1200px 0px';

export function lazyRenderer<T extends Revealable>() {
  const byDom = new WeakMap<Element, T>();
  const pending = new Set<T>();
  let idle = 0;
  const io = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) byDom.get(e.target)?.reveal();
  }, { rootMargin: MARGIN });
  const fill = () => {
    idle = 0;
    const next = [...pending].find((v) => v.dom.isConnected);
    if (!next) return; // nothing attached yet: the next watch() schedules again
    next.reveal();
    schedule();
  };
  const schedule = () => {
    if (idle || !pending.size) return;
    idle = typeof requestIdleCallback === 'function' ? requestIdleCallback(fill, { timeout: 1500 }) : window.setTimeout(fill, 200);
  };
  return {
    on: !!io,
    watch(v: T) { if (!io) return; byDom.set(v.dom, v); pending.add(v); io.observe(v.dom); schedule(); },
    forget(v: T) { if (!io) return; pending.delete(v); io.unobserve(v.dom); },
  };
}
