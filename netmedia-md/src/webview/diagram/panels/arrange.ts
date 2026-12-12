// Arrange actions for the current selection, using the toolbar's existing overflow and popover.
import type { Arrangement } from '../canvas/arrangement';
import { fieldKeys } from './lanes';
import { openPopover } from './popover';

export interface ArrangeActions {
  fit(): boolean;
  group(label: string): void;
  arrange(action: Arrangement): void;
}

const operations: [label: string, action: Arrangement][] = [
  ['Align left', { axis: 'x', align: 'start' }],
  ['Align horizontal centers', { axis: 'x', align: 'center' }],
  ['Align right', { axis: 'x', align: 'end' }],
  ['Align top', { axis: 'y', align: 'start' }],
  ['Align vertical centers', { axis: 'y', align: 'center' }],
  ['Align bottom', { axis: 'y', align: 'end' }],
  ['Distribute horizontally', { axis: 'x' }],
  ['Distribute vertically', { axis: 'y' }],
];

export function openArrange(host: HTMLElement, anchor: HTMLElement, count: number, movable: boolean, actions: ArrangeActions) {
  const content = document.createElement('div');
  content.className = 'md-dg-arrange';
  const close = () => pop.close(true);
  const button = (label: string, run: () => void, disabled = false) => {
    const button = document.createElement('button');
    button.className = 'md-dg-btn';
    button.type = 'button';
    button.textContent = label;
    button.disabled = disabled;
    button.addEventListener('click', () => { close(); run(); });
    return button;
  };
  const fit = button('Fit selection', actions.fit);
  fit.title = 'Shift+2';
  content.append(fit);
  if (count >= 2) {
    const row = document.createElement('div');
    row.className = 'md-dg-row';
    const name = document.createElement('input');
    name.type = 'text';
    name.className = 'md-dg-input';
    name.placeholder = 'Group name';
    name.setAttribute('aria-label', 'Group name');
    const add = () => { if (name.value.trim()) { close(); actions.group(name.value.trim()); } };
    const create = button('Group selection', () => actions.group(name.value.trim()), true);
    name.addEventListener('input', () => { create.disabled = !name.value.trim(); });
    fieldKeys(name, add);
    row.append(name, create);
    content.append(row);
    if (movable) {
      const grid = document.createElement('div');
      grid.className = 'md-dg-arrange-grid';
      grid.append(...operations.map(([label, action]) => button(label, () => actions.arrange(action), !action.align && count < 3)));
      content.append(grid);
    }
  }
  const pop = openPopover(host, anchor, content, { label: 'Arrange selection' });
  fit.focus({ preventScroll: true });
}
