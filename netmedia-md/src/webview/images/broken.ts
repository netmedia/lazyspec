// Placeholder for an image that failed to load: icon, alt text, path and a "Relink…" button.
import { el, svg } from '../menus/popup';
import type { Target } from './targets';

const brokenIcon = () => svg('M4 5h16v14H4z', 'M4 16l5-5 3 3', 'M15 9.5h.01', 'M14 19l6-6');

export function brokenPlaceholder(t: Target, relink: (button: HTMLButtonElement) => void): HTMLElement {
  const b = el('span', 'md-img-broken');
  b.setAttribute('role', 'img');
  b.setAttribute('aria-label', `Image not found: ${t.alt || t.src}`);
  const ic = el('span', 'md-img-broken-ic');
  ic.append(brokenIcon());
  const text = el('span', 'md-img-broken-text');
  text.append(el('span', 'md-img-broken-alt', t.alt || 'Image not found'), el('span', 'md-img-broken-path', t.src));
  const btn = el('button', 'md-btn md-img-relink', 'Relink…');
  btn.type = 'button';
  btn.title = 'Pick another image for this one';
  btn.addEventListener('mousedown', (e) => e.preventDefault());
  btn.addEventListener('click', () => relink(btn));
  b.append(ic, text, btn);
  return b;
}
