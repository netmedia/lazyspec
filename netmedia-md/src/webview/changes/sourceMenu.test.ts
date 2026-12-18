// Exercise the comparison picker through its buttons, host updates and keyboard events.
import { afterEach, expect, it, vi } from 'vitest';
import type { ChangesSourceOption } from '../../protocol';
import { mountSourceMenu } from './sourceMenu';

const sources: ChangesSourceOption[] = [
  { source: 'save', label: 'Last save', detail: '' },
  { source: 'staged', label: 'Staged', detail: '' },
  { source: 'head', label: 'HEAD · abc1234', detail: '' },
  { source: 'branch', label: 'Branch · main', target: 'main', detail: 'Your branch since main' },
  { source: 'branch', label: 'Branch…', detail: '' },
  { source: 'commit', label: 'Earlier commit…', detail: '' },
];
function fixture(selected: 'staged' | 'branch' | 'save' = 'staged') {
  const host = document.createElement('div');
  document.body.append(host);
  const post = vi.fn();
  const update = mountSourceMenu(host, post);
  const base = { type: 'changesBase', source: selected, label: sources.find(s => s.source === selected)!.label, sources, text: null } as const;
  update({ type: 'changesState', enabled: true });
  update(base);
  const trigger = host.querySelector<HTMLButtonElement>('.md-source-trigger')!;
  trigger.click();
  const menu = host.querySelector('[role="menu"]')!;
  const options = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')];
  const toggle = menu.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]')!;
  return { host, post, update, trigger, menu, options, toggle, base };
}
afterEach(() => { document.body.click(); document.body.replaceChildren(); });

it.each(['branch', 'staged', 'save'] as const)('shows all sources with a legend only under the selected %s', selected => {
  const { trigger, menu, options } = fixture(selected);
  expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
  expect(menu.getAttribute('aria-label')).toBe('Compare with');
  expect(options.map(o => o.firstChild?.textContent)).toEqual(sources.map(s => s.label));
  const checked = options.filter(o => o.getAttribute('aria-checked') === 'true');
  expect(checked).toHaveLength(1);
  const [active] = checked;
  expect(trigger.textContent).toBe('Compare with ' + active.firstChild?.textContent);
  expect(menu.querySelectorAll('.md-source-legend')).toHaveLength(1);
  const swatches = [...active.querySelectorAll<HTMLElement>('.md-source-legend > span')];
  expect(swatches.map(swatch => swatch.textContent)).toEqual(selected === 'branch'
    ? ['Working addition', 'Working removal', 'Branch addition or move', 'Branch removal']
    : ['Working addition', 'Working removal']);
  expect(swatches.map(swatch => swatch.className)).toEqual(selected === 'branch'
    ? ['added', 'removed md-from-git', 'branch-added', 'removed branch-removed md-from-git']
    : ['added', selected === 'save' ? 'removed' : 'removed md-from-git']);
  expect(swatches.filter(swatch => swatch.title).map(swatch => swatch.title)).toEqual(
    Array(selected === 'branch' ? 2 : selected === 'staged' ? 1 : 0).fill('From Git · read-only'));
});

it('moves focus, picks with Enter, and closes with Escape or outside click', () => {
  const { trigger, post, options } = fixture('branch');
  const key = (key: string) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
    document.activeElement?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  };
  key('ArrowDown');
  expect(document.activeElement).toBe(options[4]);
  key('Enter');
  expect(post).toHaveBeenLastCalledWith({ type: 'changesPickSource', source: 'branch' });
  expect(document.activeElement).toBe(trigger);
  trigger.click();
  options[3].click();
  expect(post).toHaveBeenLastCalledWith({ type: 'changesPickSource', source: 'branch', target: 'main' });
  trigger.click();
  key('Escape');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  trigger.click();
  document.body.click();
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('shows counts, toggles, stays available while hidden and disappears outside Git', () => {
  const { host, trigger, toggle, post, update, base } = fixture();
  update({ type: 'changesStatus', current: 1, total: 3 });
  expect(host.textContent).toContain('Changes 1/3');
  expect(toggle.getAttribute('aria-checked')).toBe('true');
  toggle.click();
  expect(post).toHaveBeenCalledWith({ type: 'changesToggle' });
  update({ type: 'changesState', enabled: false });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  expect(trigger.textContent).toBe('Changes hidden');
  expect(trigger.closest('[hidden]')).toBeNull();
  update({ ...base, sources: sources.slice(0, 1) });
  expect(trigger.closest('[hidden]')).toBeTruthy();
});

it('keeps menu items out of the tab order and closes without trapping Tab', () => {
  const { trigger, options, toggle } = fixture();
  expect([toggle, ...options].map(item => item.tabIndex)).toEqual(Array(7).fill(-1));
  const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
  document.activeElement?.dispatchEvent(event);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
  expect(event.defaultPrevented).toBe(false);
});

it.each([
  ['MacIntel', '⌥F5 next · ⌥⇧F5 previous · Esc close'],
  ['Win32', 'Alt+F5 next · Shift+Alt+F5 previous · Esc close'],
])('shows change shortcuts for %s', (platform, text) => {
  const stub = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  try {
    expect(fixture().menu.querySelector('.md-source-shortcuts')?.textContent).toBe(text);
  } finally { stub.mockRestore(); }
});
