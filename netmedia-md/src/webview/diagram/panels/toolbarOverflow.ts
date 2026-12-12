// Fits the live toolbar controls into one row and keeps hidden groups keyboard-accessible in More.
import { openIn, openPopover } from './popover';

const PRIORITY = ['md-dg-group-view', 'md-dg-group-layout', 'md-dg-actions', 'md-dg-group-step', 'md-dg-group-lines', 'md-dg-group-connector', 'md-dg-group-shapes'];

export class ToolbarOverflow {
  private readonly shelf = document.createElement('div');
  private readonly homes = new Map<HTMLElement, Comment>();
  private readonly observer?: ResizeObserver;

  constructor(private host: HTMLElement, private bar: HTMLElement, private trigger: HTMLButtonElement, private done: HTMLButtonElement) {
    this.shelf.className = 'md-dg-overflow';
    this.shelf.inert = true;
    this.trigger.dataset.empty = '';
    this.trigger.setAttribute('aria-haspopup', 'dialog');
    this.trigger.setAttribute('aria-expanded', 'false');
    this.bar.append(this.shelf);
    if (typeof ResizeObserver !== 'undefined') {
      this.observer = new ResizeObserver(() => this.fit());
      this.observer.observe(bar);
    }
  }

  destroy(): void {
    this.observer?.disconnect();
  }

  fit(): void {
    if (!this.bar.clientWidth) return;
    for (const group of this.bar.querySelectorAll<HTMLElement>(':scope > .md-dg-group')) {
      if (this.homes.has(group)) continue;
      const home = document.createComment('');
      group.before(home);
      this.homes.set(group, home);
      this.observer?.observe(group);
    }
    const css = getComputedStyle(this.bar);
    const gap = parseFloat(css.columnGap) || 0;
    const space = this.bar.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    const groups = [...this.homes.keys()].sort((a, b) =>
      PRIORITY.findIndex((c) => a.classList.contains(c)) - PRIORITY.findIndex((c) => b.classList.contains(c)));
    // Measure the groups at their unwrapped width, even while the tray wraps them.
    this.shelf.setAttribute('data-diagram-measuring', '');
    const widths = groups.map((group) => group.getBoundingClientRect().width).map((w) => w ? w + gap : 0);
    this.shelf.removeAttribute('data-diagram-measuring');
    const doneWidth = this.done.getBoundingClientRect().width;
    const needsMore = doneWidth + widths.reduce((sum, w) => sum + w, 0) > space;
    let remaining = space - doneWidth - (needsMore ? this.trigger.getBoundingClientRect().width + gap : 0);
    const active = document.activeElement as HTMLElement | null;
    let movedFocus = false;
    const collapsed = new Set<HTMLElement>();
    groups.forEach((group, i) => {
      if (widths[i] > remaining && widths[i] > 0) collapsed.add(group);
      else remaining -= widths[i];
    });
    for (const [group, home] of this.homes) {
      if (collapsed.has(group) === (group.parentElement === this.shelf)) continue;
      movedFocus ||= !!active && group.contains(active);
      if (collapsed.has(group)) this.shelf.append(group);
      else home.after(group);
    }
    const pop = openIn(this.host);
    if (!collapsed.size && pop?.anchor === this.trigger) pop.close();
    else if (pop && this.shelf.inert && this.shelf.contains(pop.anchor)) pop.close(true);
    this.trigger.toggleAttribute('data-empty', !collapsed.size);
    if (movedFocus) {
      if (this.shelf.inert && active && this.shelf.contains(active)) this.trigger.focus({ preventScroll: true });
      else active?.focus({ preventScroll: true });
    } else if (!collapsed.size && active === this.trigger) {
      this.done.focus({ preventScroll: true });
    }
    openIn(this.host)?.reposition();
  }

  open(): void {
    const previous = openIn(this.host);
    if (previous?.el.contains(this.shelf)) { previous.close(true); return; }
    this.shelf.inert = false;
    const pop = openPopover(this.host, this.trigger, this.shelf, {
      label: 'More diagram controls',
      ...(this.host.closest('[data-docked-diagram]') ? { shelfAfter: this.bar } : { mount: this.bar }),
      onClose: () => {
        this.shelf.inert = true;
        this.bar.append(this.shelf);
      },
    });
    pop.el.classList.add('md-dg-overflow-popup');
    pop.reposition();
    pop.el.tabIndex = -1;
    const first = [...this.shelf.querySelectorAll<HTMLElement>(':is(button, select, input):not(:disabled)')]
      .find((control) => control.getClientRects().length);
    (first ?? pop.el).focus({ preventScroll: true });
  }
}
