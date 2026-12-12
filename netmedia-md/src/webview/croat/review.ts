// The review bar of an explicit proofread: a slim, NON-MODAL strip at the bottom centre while the review has suggestions,
// "Croatian · N suggestions  Accept all  Dismiss all  ‹ ›  ×". It never takes focus by itself (mousedown is cancelled, so
// the caret stays in the text), the count is announced politely, and a key a button handles stops in the webview.
// Hidden at 0. Labels via textContent only.
import { el, svg } from '../menus/popup';

export interface ReviewActions {
  acceptAll(): void;
  dismissAll(): void;
  /** Move the caret to the previous (-1) or next (1) suggestion. */
  step(dir: 1 | -1): void;
  end(): void;
}

export interface ReviewBar {
  readonly el: HTMLElement;
  /** `checking`: an explicit proofread is running (the bar shows "Checking Croatian…" even with no suggestions yet). */
  render(count: number, applicable: number, checking?: boolean): void;
  destroy(): void;
}

export const countLabel = (n: number) => `${n} suggestion${n === 1 ? '' : 's'}`;

export function mountReviewBar(act: ReviewActions, focusText: () => void): ReviewBar {
  const bar = el('div', 'md-croat-bar');
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Croatian proofreading review');
  bar.hidden = true;
  const count = el('span', 'md-croat-count');
  count.setAttribute('aria-live', 'polite');
  count.setAttribute('aria-atomic', 'true');
  const btn = (cls: string, label: string, content: string | SVGElement, run: () => void) => {
    const b = el('button', `md-croat-barbtn ${cls}`);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = label;
    if (typeof content === 'string') b.textContent = content; else b.append(content);
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', run);
    return b;
  };
  const accept = btn('md-croat-all', 'Accept all suggestions', 'Accept all', act.acceptAll);
  const dismiss = btn('md-croat-none', 'Dismiss all suggestions', 'Dismiss all', act.dismissAll);
  const prev = btn('md-croat-prev', 'Previous suggestion', svg('M14.5 6l-6 6 6 6'), () => act.step(-1));
  const next = btn('md-croat-next', 'Next suggestion', svg('M9.5 6l6 6-6 6'), () => act.step(1));
  const close = btn('md-croat-end', 'End review', svg('M7 7l10 10', 'M17 7L7 17'), act.end);
  bar.append(el('span', 'md-croat-title', 'Croatian'), el('span', 'md-croat-dot', '·'), count, accept, dismiss, el('span', 'md-sep'), prev, next, close);
  // Enter/Space activate natively; Esc returns to the text. Either way VS Code must not also see the key.
  bar.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); focusText(); }
    if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') e.stopPropagation();
  });
  document.body.append(bar);

  return {
    el: bar,
    render(n, applicable, checking = false) {
      const on = n > 0 || checking;
      bar.classList.toggle('md-croat-bar-checking', checking);
      bar.classList.toggle('md-croat-bar-empty', n === 0);
      if (!on && bar.contains(document.activeElement)) focusText();
      bar.hidden = !on;
      document.body.classList.toggle('md-croat-reviewing', on);
      const text = checking ? (n ? `Checking… · ${countLabel(n)}` : 'Checking…') : countLabel(n); // the bar title already says "Croatian"
      if (count.textContent !== text) count.textContent = text;
      const leaveAccept = applicable === 0 && document.activeElement === accept;
      accept.disabled = applicable === 0;
      if (leaveAccept && on) (n ? next : close).focus();
    },
    destroy() {
      document.body.classList.remove('md-croat-reviewing');
      bar.remove();
    },
  };
}
