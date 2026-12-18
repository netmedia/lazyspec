// The path line at the top of the page: a quiet breadcrumb of the file's workspace-relative path. Click copies the path
// (the host computes it). Display only: it is never part of the document and never posts an edit.
import type { HostMessage } from '../protocol';
import { mountSourceMenu } from './changes/sourceMenu';
import { copyPath, onChangesMenu, post } from './bridge';
import { el } from './menus/popup';
import { toast } from './toast';

let bar: HTMLButtonElement | undefined;
let observer: ResizeObserver | undefined;

/** Prefer all directories, then the first directory and an ellipsis, then the filename alone. */
function fitPath(): void {
  if (!bar || !bar.clientWidth) return;
  bar.dataset.fit = 'full';
  if (bar.scrollWidth <= bar.clientWidth) return;
  if (bar.querySelector('.md-pathbar-short')) {
    bar.dataset.fit = 'short';
    if (bar.scrollWidth <= bar.clientWidth) return;
  }
  bar.dataset.fit = 'name';
}

/** Copy the path through the host and confirm with the shared toast (also used by the page actions menu). */
export async function copyDocPathToast(): Promise<void> {
  const { message } = await copyPath();
  toast(message);
}

export function mountPathBar(host: HTMLElement): void {
  observer?.disconnect();
  bar = el('button', 'md-pathbar');
  bar.type = 'button';
  bar.hidden = true;
  bar.title = 'Copy path';
  bar.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  bar.addEventListener('click', () => void copyDocPathToast());
  host.prepend(bar);
  onChangesMenu(mountSourceMenu(host, post));
  if (typeof ResizeObserver !== 'undefined') {
    observer = new ResizeObserver(fitPath);
    observer.observe(bar);
  }
  window.addEventListener('md-settings', fitPath);
}

/** The host's `docPath`: draw the breadcrumb (text nodes only), or hide the line for an untitled file. */
export function showDocPath(m: Extract<HostMessage, { type: 'docPath' }>): void {
  if (!bar) return;
  bar.hidden = m.segments.length === 0;
  bar.disabled = !m.copyable;
  const path = m.segments.join('/');
  bar.title = path;
  bar.setAttribute('aria-label', m.copyable ? `Copy path: ${path}` : path);
  const directories = el('span', 'md-pathbar-directories');
  const dirs = m.segments.slice(0, -1);
  const separator = () => el('span', 'md-pathbar-sep', '›');
  if (dirs.length) {
    directories.append(el('span', 'md-pathbar-dir', dirs[0]), separator());
    if (dirs.length > 1) {
      const middle = el('span', 'md-pathbar-middle');
      dirs.slice(1).forEach(dir => middle.append(el('span', 'md-pathbar-dir', dir), separator()));
      const short = el('span', 'md-pathbar-short');
      short.append(el('span', '', '…'), separator());
      directories.append(middle, short);
    }
  }
  const name = m.segments.at(-1);
  bar.replaceChildren(...(dirs.length ? [directories] : []), ...(name ? [el('span', 'md-pathbar-name', name)] : []));
  bar.dataset.fit = 'full';
  fitPath();
}
