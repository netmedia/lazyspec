// "Linked from N pages" footer under the document (outside the editor, never part of the document). Display only.
import type { Backlink } from '../../protocol';
import { listBacklinks, onHostMessage, post } from '../bridge';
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
  const marker = document.createElement('div');
  marker.setAttribute('aria-hidden', 'true');
  marker.style.height = '1px';
  const section = el('section', 'md-backlinks');
  section.setAttribute('aria-label', 'Backlinks');
  section.hidden = true;
  host.append(marker, section);

  let near = false;
  let stale = true;
  let busy = false;
  const load = async () => {
    if (busy || !near || !stale || document.hidden) return;
    busy = true;
    stale = false;
    try { render(section, await listBacklinks()); } finally { busy = false; }
  };
  const observer = new IntersectionObserver((entries) => {
    near = entries[entries.length - 1].isIntersecting;
    void load();
  }, { rootMargin: '1000px 0px' });
  let started = false;
  onHostMessage((message) => {
    // The empty editor is briefly short enough to put the footer on screen before the initial document arrives.
    if (started || message.type !== 'update') return;
    started = true;
    observer.observe(marker);
  });
  const refresh = () => {
    if (busy) return;
    stale = true;
    void load();
  };
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
}
