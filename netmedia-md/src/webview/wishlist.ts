// The opt-in wishlist menu is editor chrome. It never reads or serializes the document.
import { WISH_STATUSES, WISH_TITLE_LIMIT, type HostMessage, type WishlistAction, type WishlistSnapshot, type WishStatus } from '../protocol';
import { post } from './bridge';
import { closeOnOutside, el, Popup, svg } from './menus/popup';

const labels: Record<WishStatus, string> = {
  open: 'Open', approved: 'Approved', completed: 'Completed', rejected: 'Rejected', discarded: 'Discarded',
};

function validSnapshot(snapshot: WishlistSnapshot | undefined): snapshot is WishlistSnapshot {
  return !!snapshot && typeof snapshot.folderExists === 'boolean'
    && (snapshot.notice === undefined || typeof snapshot.notice === 'string')
    && Array.isArray(snapshot.items) && snapshot.items.every((wish) => wish
      && typeof wish.id === 'string' && typeof wish.title === 'string' && wish.title.length <= WISH_TITLE_LIMIT
      && typeof wish.created === 'string' && WISH_STATUSES.includes(wish.status));
}

export function mountWishlist(host: HTMLElement): (message: Extract<HostMessage, { type: 'wishlist' | 'openWishlist' }>) => void {
  const button = el('button', 'md-view-settings md-wishlist-button');
  button.type = 'button';
  button.hidden = true;
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.append(svg('M5 7h14', 'M5 12h14', 'M5 17h8'), 'Wishlist');
  host.prepend(button);

  let menu: Popup | undefined;
  let status: HTMLDivElement | undefined;
  let snapshot: WishlistSnapshot | undefined;
  const position = () => menu?.place(button.getBoundingClientRect());
  const run = (action: WishlistAction) => {
    menu?.close();
    button.focus({ preventScroll: true });
    post(action);
  };
  const render = () => {
    if (!menu || !status) return;
    const items = snapshot?.items ?? [];
    status.textContent = snapshot?.notice ?? (items.length ? '' : snapshot ? 'No wishes yet.' : 'Loading wishes…');
    menu.setItems([
      { title: 'Add wish…', id: 'addWish', run: () => run({ type: 'addWish' }) },
      ...(snapshot?.folderExists ? [{ title: 'Open wishlist folder', id: 'openWishlistFolder', run: () => run({ type: 'openWishlistFolder' }) }] : []),
      ...items.map((wish) => ({
        id: wish.id, title: wish.title, section: 'Wishes', desc: `${wish.created.slice(0, 10)} · ${labels[wish.status]}`,
        struck: wish.status !== 'open' && wish.status !== 'approved',
        run: () => run({ type: 'openWish', id: wish.id }),
      })),
    ]);
  };

  button.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
  });
  button.addEventListener('mousedown', (event) => {
    if (menu && event.button === 0) event.preventDefault(); // keep menu focus until the click toggles it closed
  });
  button.addEventListener('click', () => {
    if (menu) { menu.close(); button.focus({ preventScroll: true }); return; }
    menu = new Popup('md-wishlist-menu', 'menu', 'Wishlist', {
      onClose: () => {
        menu = undefined;
        status = undefined;
        button.setAttribute('aria-expanded', 'false');
        button.removeAttribute('aria-controls');
        window.removeEventListener('resize', position);
        window.removeEventListener('scroll', position);
      },
    });
    status = el('div', 'md-empty md-popup-status');
    status.setAttribute('role', 'status');
    menu.el.append(status);
    button.setAttribute('aria-expanded', 'true');
    button.setAttribute('aria-controls', menu.list.id);
    render();
    closeOnOutside(menu, button);
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, { passive: true });
    menu.focus(button);
    post({ type: 'listWishes' });
  });

  return (message) => {
    if (message.type === 'openWishlist') {
      if (menu) menu.focus(button);
      else if (!button.hidden) button.click();
      return;
    }
    if (typeof message.enabled !== 'boolean') return;
    if (!message.enabled) menu?.close();
    button.hidden = !message.enabled;
    snapshot = message.enabled && validSnapshot(message.snapshot) ? message.snapshot : undefined;
    render();
  };
}
