// Keep primary diagram actions in one row and move secondary controls into a disclosure when space is limited.
import { el } from '../menus/popup';

const visible = (control: HTMLElement) => control.getClientRects().length > 0
  && getComputedStyle(control).visibility === 'visible' && !control.matches(':disabled');

export function responsiveDiagramActions(bar: HTMLElement, pane: HTMLElement, items: HTMLElement[],
  fold: (item: HTMLElement) => boolean, minWidth: number, ems: number, signal: AbortSignal) {
  const more = el('button', 'md-diagram-button md-diagram-more', '⋯');
  more.type = 'button';
  more.hidden = true;
  more.title = 'More diagram actions';
  more.setAttribute('aria-label', more.title);
  more.setAttribute('aria-expanded', 'false');
  more.setAttribute('aria-haspopup', 'dialog');
  const pop = el('div', 'md-diagram-actions-popover');
  pop.setAttribute('popover', 'auto');
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', more.title);
  const homes = items.map(item => {
    const home = document.createComment('');
    item.before(home);
    return { item, home };
  });
  bar.lastElementChild?.before(more);
  bar.append(pop);

  const opened = () => pop.matches(':popover-open');
  const position = () => {
    const anchor = more.getBoundingClientRect();
    const width = pop.offsetWidth;
    pop.style.left = `${Math.max(8, Math.min(anchor.right - width, document.documentElement.clientWidth - width - 8))}px`;
    const below = anchor.bottom + 4;
    pop.style.top = `${below + pop.offsetHeight <= window.innerHeight - 8 ? below : Math.max(8, anchor.top - pop.offsetHeight - 4)}px`;
  };
  const dismiss = (returnFocus = false) => {
    if (!opened()) return;
    pop.hidePopover();
    if (returnFocus && !more.hidden) more.focus({ preventScroll: true });
  };
  const open = (focus?: HTMLElement) => {
    if (!visible(more)) return false;
    if (!opened()) pop.showPopover();
    position();
    (focus ?? [...pop.querySelectorAll<HTMLElement>('button, input')].find(visible))?.focus({ preventScroll: true });
    return true;
  };
  more.popoverTargetElement = pop;
  more.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }, { signal });
  pop.addEventListener('toggle', () => {
    more.setAttribute('aria-expanded', String(opened()));
    if (opened()) {
      position();
      if (!pop.contains(document.activeElement)) open();
    }
  }, { signal });
  pop.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !e.isComposing && !e.defaultPrevented) {
      e.preventDefault();
      e.stopPropagation();
      dismiss(true);
    }
  }, { signal });

  const refresh = () => {
    const width = pane.clientWidth;
    if (!width) return;
    const compact = width < Math.max(minWidth, parseFloat(getComputedStyle(bar).fontSize) * ems);
    const focused = document.activeElement instanceof HTMLElement && bar.contains(document.activeElement)
      ? document.activeElement : null;
    for (const { item, home } of homes) {
      const move = compact && fold(item);
      if (move && item.parentElement !== pop) pop.append(item);
      else if (!move && item.parentElement === pop) home.after(item);
    }
    more.hidden = ![...pop.children].some(item => !(item as HTMLElement).hidden);
    if (more.hidden) dismiss();
    if (opened()) position();
    if (!focused) return;
    const target = visible(focused) ? focused : visible(more) ? more
      : [...bar.querySelectorAll<HTMLButtonElement>(':scope > button')].reverse().find(visible);
    if (target && document.activeElement !== target) target.focus({ preventScroll: true });
  };
  const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(refresh);
  observer?.observe(pane);
  observer?.observe(bar);
  window.addEventListener('md-settings', refresh, { signal });
  signal.addEventListener('abort', () => { observer?.disconnect(); dismiss(); }, { once: true });
  return { refresh, focus: (field: HTMLElement) => pop.contains(field) && open(field) };
}
