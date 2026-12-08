// One popover at a time inside the visual diagram editor (More shapes, the handle mini menu, Lanes, keyboard help): placed
// under its anchor within the editor, closed by Escape, a click outside or the caller; focus returns to the anchor on Escape.
// Plain keys stop here (sync.ts rule: VS Code must not see keys the editor handles); ⌘/Ctrl chords pass, so ⌘S still saves.

export interface Popover {
  readonly el: HTMLElement;
  readonly anchor: HTMLElement;
  close(focusAnchor?: boolean): void;
  reposition(): void;
}

export interface PopoverOptions {
  /** Accessible name of the popover. */
  label: string;
  role?: 'dialog' | 'menu';
  mount?: HTMLElement;
  /** Put the browser toolbar tray beside the diagram, or beneath the bar when space runs out. */
  shelfAfter?: HTMLElement;
  onClose?: () => void;
}

const open = new WeakMap<HTMLElement, Popover>();

/** The popover open in `host`, if any. */
export const openIn = (host: HTMLElement): Popover | undefined => open.get(host);

/** Open `content` in a popover under `anchor`, positioned inside `host` (a positioned element). Closes any other one. */
export function openPopover(host: HTMLElement, anchor: HTMLElement, content: HTMLElement, o: PopoverOptions): Popover {
  const previous = open.get(host);
  const previousTray = previous?.el.contains(anchor) && previous.el.hasAttribute('data-diagram-toolbar-tray')
    ? previous.anchor.parentElement : null;
  const shelfAfter = o.shelfAfter ?? previousTray;
  if (previous?.el.contains(anchor)) anchor = previous.anchor;
  previous?.close();
  const el = document.createElement('div');
  el.className = 'md-dg-pop';
  el.setAttribute('role', o.role ?? 'dialog');
  el.setAttribute('aria-label', o.label);
  el.append(content);
  const mount = o.mount ?? host;
  if (shelfAfter) {
    el.dataset.diagramToolbarTray = '';
    shelfAfter.after(el);
  } else {
    mount.append(el);
  }
  const reposition = () => {
    if (shelfAfter) {
      const room = Math.max(0, Math.floor(shelfAfter.getBoundingClientRect().left - 24));
      el.style.setProperty('--dg-toolbar-space', `${room}px`);
      el.toggleAttribute('data-diagram-toolbar-side', room >= 228);
      return;
    }
    const h = mount.getBoundingClientRect(), a = anchor.getBoundingClientRect();
    const gap = 8;
    const left = Math.max(gap, Math.min(a.left, window.innerWidth - el.offsetWidth - gap));
    const below = a.bottom + 4;
    const preferred = below + el.offsetHeight > window.innerHeight - gap ? a.top - 4 - el.offsetHeight : below;
    const top = Math.max(gap, Math.min(preferred, window.innerHeight - el.offsetHeight - gap));
    el.style.left = `${left - h.left}px`;
    el.style.top = `${top - h.top}px`;
  };
  reposition();
  anchor.setAttribute('aria-expanded', 'true');

  const outside = (e: PointerEvent) => {
    const t = e.target as Node;
    if (!el.contains(t) && !anchor.contains(t)) pop.close();
  };
  let closed = false;
  const pop: Popover = {
    el,
    anchor,
    reposition,
    close(focusAnchor = false) {
      if (closed) return;
      closed = true;
      document.removeEventListener('pointerdown', outside, true);
      el.remove();
      anchor.setAttribute('aria-expanded', 'false');
      if (open.get(host) === pop) open.delete(host);
      if (focusAnchor && anchor.isConnected) anchor.focus({ preventScroll: true });
      o.onClose?.();
    },
  };
  el.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey) return;
    e.stopPropagation();
    if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); pop.close(true); }
  });
  document.addEventListener('pointerdown', outside, true);
  open.set(host, pop);
  return pop;
}
