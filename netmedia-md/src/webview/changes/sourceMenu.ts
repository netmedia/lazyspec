// Path-bar comparison picker. The host owns the sources, selection and visibility setting.
import { shortcutLabel } from '../shortcuts';
import type { ChangesSourceOption, HostMessage, WebviewMessage } from '../../protocol';
import { el } from '../menus/popup';
import { markGitHistory } from './historyLabel';

type Base = Extract<HostMessage, { type: 'changesBase' }>;
type Update = Base | Extract<HostMessage, { type: 'changesState' }> | Extract<WebviewMessage, { type: 'changesStatus' }>;

function button(className: string, label: string) {
  const node = el('button', className, label);
  node.type = 'button';
  return node;
}

function legend(source: Base['source']) {
  const row = el('span', 'md-source-legend');
  row.append(el('span', 'added', 'Working addition'));
  const removed = el('span', 'removed', 'Working removal');
  row.append(source === 'save' ? removed : markGitHistory(removed));
  if (source === 'branch') row.append(
    el('span', 'branch-added', 'Branch addition or move'),
    markGitHistory(el('span', 'removed branch-removed', 'Branch removal')),
  );
  return row;
}

export function mountSourceMenu(host: HTMLElement, send: (message: WebviewMessage) => void) {
  const root = el('div', 'md-source');
  root.hidden = true;
  const summary = el('span', 'md-source-summary');
  const trigger = button('md-source-trigger', '');
  trigger.setAttribute('aria-haspopup', 'menu');
  trigger.setAttribute('aria-expanded', 'false');
  const popup = el('div', 'md-source-popup');
  popup.hidden = true;
  popup.setAttribute('role', 'menu');
  popup.setAttribute('aria-label', 'Compare with');
  const toggle = button('md-source-toggle', 'Show changes');
  toggle.setAttribute('role', 'menuitemcheckbox');
  toggle.setAttribute('aria-checked', 'false');
  toggle.tabIndex = -1;
  const list = el('div', 'md-source-list');
  list.setAttribute('role', 'group');
  const heading = el('div', 'md-source-heading', 'Compare with');
  heading.setAttribute('aria-hidden', 'true');
  const shortcuts = `${shortcutLabel('nextChange')} next · ${shortcutLabel('previousChange')} previous`;
  popup.append(toggle, heading, list, el('div', 'md-source-shortcuts', shortcuts + ' · Esc close'));
  root.append(summary, trigger, popup);
  host.append(root);
  let enabled = false;
  let label = '';
  let optionsKey = '';

  function outside(event: Event) {
    if (event.target instanceof Node && !root.contains(event.target)) close(false);
  }
  function close(restoreFocus: boolean) {
    popup.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('click', outside, true);
    if (restoreFocus) trigger.focus();
  }
  function open() {
    popup.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('click', outside, true);
    (list.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? toggle).focus();
  }
  trigger.addEventListener('click', () => popup.hidden ? open() : close(true));
  toggle.addEventListener('click', () => { close(true); send({ type: 'changesToggle' }); });
  root.addEventListener('focusout', event => {
    if (!popup.hidden && event.relatedTarget instanceof Node && !root.contains(event.relatedTarget)) close(false);
  });
  root.addEventListener('keydown', event => {
    if (event.key === 'Tab' && !popup.hidden) {
      close(true);
      return;
    }
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (popup.hidden) open();
      else {
        const buttons = Array.from(popup.querySelectorAll('button'));
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
        buttons[(index + delta + buttons.length) % buttons.length].focus();
      }
    } else if (event.key === 'Escape' && !popup.hidden) close(true);
    else if ((event.key === 'Enter' || event.key === ' ') && event.target instanceof HTMLButtonElement) {
      if (!event.repeat) event.target.click();
    } else return;
    event.preventDefault();
    event.stopPropagation();
  });

  function option(item: ChangesSourceOption, selected: boolean) {
    const node = button('md-source-option', item.source === 'commit' ? 'Earlier commit…' : item.label);
    node.setAttribute('role', 'menuitemradio');
    node.setAttribute('aria-checked', String(selected));
    node.tabIndex = -1;
    node.title = item.detail;
    if (item.target) node.append(el('span', 'md-source-detail', item.detail));
    if (selected) node.append(legend(item.source));
    node.addEventListener('click', () => {
      close(true);
      send({ type: 'changesPickSource', source: item.source, ...(item.target && { target: item.target }) });
    });
    return node;
  }

  return (m: Update) => {
    if (m.type === 'changesStatus') {
      summary.textContent = enabled && m.total ? 'Changes ' + m.current + '/' + m.total : '';
      return;
    }
    if (m.type === 'changesState') {
      enabled = m.enabled;
      toggle.setAttribute('aria-checked', String(enabled));
      if (!enabled) summary.textContent = '';
    } else {
      label = m.label;
      root.hidden = !m.sources.some(item => item.source === 'staged');
      if (root.hidden) close(false);
      const key = JSON.stringify([m.source, m.sources]);
      if (optionsKey !== key) {
        optionsKey = key;
        const focused = list.contains(document.activeElement);
        list.replaceChildren(...m.sources.map(item => option(item,
          item.source === m.source && (item.source !== 'branch' || !!item.target))));
        if (focused && !popup.hidden) (list.querySelector<HTMLButtonElement>('[aria-checked="true"]') ?? toggle).focus();
      }
    }
    trigger.textContent = enabled ? 'Compare with ' + label : 'Changes hidden';
    trigger.title = trigger.textContent;
  };
}
