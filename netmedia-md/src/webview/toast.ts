// A short confirmation ("Link copied") at the bottom of the view, announced politely to screen readers. Shared by every track.
import { el } from './menus/popup';

let node: HTMLElement | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

export function toast(text: string, ms = 1800, parent: HTMLElement = document.body) {
  node ??= Object.assign(el('div', 'md-toast'), { role: 'status' });
  if (node.parentElement !== parent) parent.append(node);
  node.setAttribute('aria-live', 'polite');
  node.textContent = text;
  node.classList.add('on');
  clearTimeout(timer);
  timer = setTimeout(() => node?.classList.remove('on'), ms);
}
