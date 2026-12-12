// Keeps the preview's primary action reachable as the full row scrolls past its diagram.
const STICKY_TOP = 52;
const SCROLL_IDLE_MS = 180;

// A single document listener keeps hover controls quiet during wheel and momentum scrolling.
export function mountPreviewScrollState() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastTop = window.scrollY;
  window.addEventListener('scroll', () => {
    const top = window.scrollY;
    if (top === lastTop) return;
    lastTop = top;
    document.body.setAttribute('data-md-page-scrolling', '');
    clearTimeout(timer);
    timer = setTimeout(() => document.body.removeAttribute('data-md-page-scrolling'), SCROLL_IDLE_MS);
  }, { passive: true });
}

export function installPreviewDock(block: HTMLElement, actions: HTMLElement, signal: AbortSignal) {
  let frame = 0;
  let nearPane = true;
  actions.style.setProperty('--diagram-dock-top', `${STICKY_TOP}px`);
  const update = () => {
    frame = 0;
    if (!block.isConnected) return;
    const bounds = block.getBoundingClientRect();
    const primary = actions.querySelector<HTMLButtonElement>('.md-preview-edit:not([hidden])')
      ?? actions.querySelector<HTMLButtonElement>('.md-preview-zoom:not([hidden])')
      ?? actions.querySelector<HTMLButtonElement>('.md-preview-source');
    const docked = !!primary && bounds.top < STICKY_TOP - 1 && bounds.bottom > STICKY_TOP
      && !block.classList.contains('md-preview-visual-mode');
    const focus = document.activeElement;
    if (docked && primary && focus !== primary && actions.contains(focus)) primary.focus({ preventScroll: true });
    const inset = Math.max(0, document.documentElement.clientWidth - bounds.right - 4);
    if (docked) actions.querySelector<HTMLElement>(':popover-open')?.hidePopover();
    if (docked) actions.style.setProperty('--diagram-dock-offset', `${inset}px`);
    actions.toggleAttribute('data-docked', docked);
  };
  const schedule = () => { frame ||= requestAnimationFrame(update); };
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
  observer?.observe(block);
  const intersection = typeof IntersectionObserver === 'undefined' ? undefined : new IntersectionObserver(([entry]) => {
    nearPane = entry.isIntersecting;
    schedule();
  }, { rootMargin: '64px 0px' });
  intersection?.observe(block);
  window.addEventListener('scroll', () => { if (nearPane) schedule(); }, { passive: true, signal });
  window.addEventListener('resize', schedule, { signal });
  window.addEventListener('md-settings', schedule, { signal });
  signal.addEventListener('abort', () => { observer?.disconnect(); intersection?.disconnect(); cancelAnimationFrame(frame); }, { once: true });
  return update;
}
