// Compact two-state Git review view selector shared by editable and comparison views.
import { el, svg } from '../menus/popup';
import { post } from '../bridge';

export function mountChangeViewSwitch(host: HTMLElement, current: 'document' | 'compare'): HTMLElement {
  const root = el('div', 'md-change-view-switch');
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Git changes view');
  root.hidden = true;
  const icons = { document: ['M7 3h7l4 4v14H7z', 'M14 3v4h4', 'M10 12h5', 'M10 16h5'], compare: ['M3 5h8v14H3z', 'M13 5h8v14h-8z'] } as const;
  for (const [value, label] of [['document', 'In document'], ['compare', 'Side by side']] as const) {
    const button = el('button', '');
    button.append(svg(...icons[value]));
    button.title = label;
    button.setAttribute('aria-label', label);
    button.type = 'button';
    button.setAttribute('aria-pressed', String(value === current));
    button.addEventListener('click', () => {
      if (value !== current) post(value === 'document' ? { type: 'compareOpenDocument' } : { type: 'changesSwitchCompare' });
    });
    button.addEventListener('keydown', event => {
      if (event.key === ' ' || event.key === 'Enter') event.stopPropagation();
    });
    root.append(button);
  }
  const outline = host.querySelector('.md-outline-toggle');
  host.insertBefore(root, outline);
  return root;
}
