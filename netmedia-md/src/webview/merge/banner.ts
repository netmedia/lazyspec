// Non-blocking disk change notice above the document, outside the editable surface.
import type { DiskChangeAction, HostMessage } from '../../protocol';

export function diskChangeBanner(page: HTMLElement, respond: (action: DiskChangeAction, notice: number) => void) {
  const banner = document.createElement('section');
  banner.className = 'md-disk-banner';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  const actions = document.createElement('div');
  actions.className = 'md-disk-actions';
  actions.hidden = true;
  banner.append(status, actions);
  page.before(banner);

  let notice = 0, count = 0;
  for (const [action, label] of [['merge', 'Merge'], ['compare', 'Compare'], ['keepMine', 'Keep mine'], ['close', '×']] as const) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    if (action === 'merge') button.className = 'md-disk-primary';
    if (action === 'close') button.setAttribute('aria-label', 'Close disk change banner');
    button.addEventListener('click', () => { if (count) respond(action, notice); });
    actions.append(button);
  }
  actions.addEventListener('keydown', e => {
    if (e.target instanceof HTMLButtonElement && (e.key === 'Enter' || e.key === ' ')) e.stopPropagation();
  });

  return (message: Extract<HostMessage, { type: 'diskChange' }>) => {
    if (!Number.isSafeInteger(message.notice) || message.notice < notice || !Number.isSafeInteger(message.count) || message.count < 0) return;
    notice = message.notice;
    count = message.count;
    status.textContent = count ? `The file was changed on disk · ${count} ${count === 1 ? 'change' : 'changes'}` : '';
    actions.hidden = !count;
    banner.toggleAttribute('data-visible', !!count);
  };
}
