// One hover lifecycle for both compare panes and the overview, outside scroll containers.
import { el } from '../menus/popup';

export type HoverTarget = {
  key: string;
  element: HTMLElement;
  kind: 'tick' | 'word';
  title: string;
  open: () => void;
};

export function mountCompareHover(host: HTMLElement) {
  let elements = new Map<HTMLElement, HoverTarget>();
  let current: HoverTarget | undefined;
  let tooltip: HTMLElement | undefined;
  let showTimer: ReturnType<typeof setTimeout> | undefined;
  let hideTimer: ReturnType<typeof setTimeout> | undefined;
  let dismissedAt: { x: number; y: number } | undefined;

  function clearShow() { clearTimeout(showTimer); showTimer = undefined; }
  function clearHide() { clearTimeout(hideTimer); hideTimer = undefined; }
  function close() {
    clearShow();
    clearHide();
    tooltip?.remove();
    tooltip = undefined;
    current = undefined;
  }
  function position() {
    if (!tooltip || !current) return;
    const anchor = current.element.getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = tooltip;
    const viewport = document.documentElement;
    tooltip.style.left = Math.max(8, Math.min(anchor.left - width - 8, viewport.clientWidth - width - 8)) + 'px';
    tooltip.style.top = Math.max(8, Math.min(anchor.top + (anchor.height - height) / 2, viewport.clientHeight - height - 8)) + 'px';
  }
  function leave() {
    clearShow();
    if (!tooltip) { close(); return; }
    clearHide();
    hideTimer = setTimeout(close, 300);
  }
  function enter(target: HoverTarget) {
    clearHide();
    if (current?.key === target.key) return;
    close();
    current = target;
    showTimer = setTimeout(() => {
      showTimer = undefined;
      if (!current?.element.isConnected) { close(); return; }
      if (current.kind === 'word') {
        const open = current.open;
        close();
        open();
        return;
      }
      tooltip = el('div', 'md-compare-tooltip', current.title);
      tooltip.setAttribute('role', 'tooltip');
      tooltip.addEventListener('pointerenter', clearHide);
      tooltip.addEventListener('pointerleave', event => {
        if (!current?.element.contains(event.relatedTarget as Node | null)) leave();
      });
      document.body.append(tooltip);
      position();
    }, 150);
  }
  function find(node: EventTarget | null) {
    for (let element = node instanceof Element ? node : null; element && element !== host; element = element.parentElement) {
      if (element instanceof HTMLElement && elements.has(element)) return elements.get(element);
    }
  }
  const dismissed = (event: PointerEvent) => dismissedAt?.x === event.clientX && dismissedAt.y === event.clientY;
  host.addEventListener('pointermove', event => {
    if (!dismissedAt || dismissed(event)) return;
    dismissedAt = undefined;
    const target = find(event.target);
    if (target) enter(target);
  });
  host.addEventListener('pointerover', event => {
    if (dismissed(event)) return;
    dismissedAt = undefined;
    const target = find(event.target);
    if (target && target !== find(event.relatedTarget)) enter(target);
  });
  host.addEventListener('pointerout', event => {
    const target = find(event.target);
    if (!target || target !== current || target === find(event.relatedTarget)) return;
    if (tooltip?.contains(event.relatedTarget as Node | null)) return;
    leave();
  });
  host.addEventListener('click', event => {
    const target = find(event.target);
    if (target?.kind === 'word') { close(); target.open(); }
  });
  window.addEventListener('resize', position);
  return {
    close,
    dismiss(event: PointerEvent) {
      dismissedAt = { x: event.clientX, y: event.clientY };
      close();
    },
    position,
    isOpen: () => !!current,
    contains: (node: Node) => tooltip?.contains(node) ?? false,
    updateTitles(titleFor: (element: HTMLElement) => string | undefined) {
      for (const target of elements.values()) {
        const title = titleFor(target.element);
        if (title !== undefined) target.title = title;
      }
      if (tooltip && current) { tooltip.textContent = current.title; position(); }
    },
    replaceTargets(next: HoverTarget[]) {
      const targets = new Map(next.map(target => [target.key, target]));
      elements = new Map(next.map(target => [target.element, target]));
      if (!current) return;
      current = targets.get(current.key);
      if (!current) { close(); return; }
      if (tooltip) {
        tooltip.textContent = current.title;
        position();
      }
    },
  };
}
