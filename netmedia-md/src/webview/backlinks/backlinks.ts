// "Linked from N pages" footer under the document (outside the editor, never part of the document). Display only.
import type { Backlink } from '../../protocol';
import { listBacklinks, post } from '../bridge';
import { el } from '../menus/popup';

export function render(section: HTMLElement, links: Backlink[]) {
  section.hidden = links.length === 0;
  const label = el('h2', 'md-bl-label', `Linked from ${links.length} ${links.length === 1 ? 'page' : 'pages'}`);
  const rows = links.map((l) => {
    const b = el('button', 'md-bl-row');
    b.type = 'button';
    b.append(el('span', 'md-bl-title', l.title), el('span', 'md-bl-path', l.detail));
    if (l.snippet) b.append(el('span', 'md-bl-snip', l.snippet));
    b.addEventListener('click', () => post({ type: 'openLink', href: l.href }));
    return b;
  });
  section.replaceChildren(label, ...rows);
}

export function mountBacklinks(host: HTMLElement): void {
  const section = el('section', 'md-backlinks');
  section.setAttribute('aria-label', 'Backlinks');
  section.hidden = true;
  host.append(section);
  let busy = false;
  const load = async () => {
    if (busy) return;
    busy = true;
    try { render(section, await listBacklinks()); } finally { busy = false; }
  };
  void load();
  window.addEventListener('focus', () => void load());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void load(); });
}
