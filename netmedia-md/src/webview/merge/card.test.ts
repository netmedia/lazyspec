// Exercise conflict choices and navigation using the actual card DOM.
import { expect, it, vi } from 'vitest';
import { isResolveMerge } from '../../protocol';
import { conflictCard } from './card';

it('anchors alternatives and sends each decision for the selected conflict', () => {
  const block = document.createElement('p'), choose = vi.fn(), anchor = vi.fn(() => block);
  document.body.append(block);
  const show = conflictCard(anchor, choose);
  const cards = [{ id: 8, line: 2, mine: '<img src=x>', external: 'right' }, { id: 9, line: 12, mine: 'local', external: '' }];
  show(cards);
  const panel = document.querySelector<HTMLElement>('.md-merge-card')!;
  expect(panel.querySelector('img')).toBeNull();
  expect(panel.textContent).toContain('<img src=x>');
  const click = (name: string) => [...panel.querySelectorAll('button')].find(b => b.textContent === name)!.click();
  panel.scrollIntoView = vi.fn();
  click('Next');
  expect(anchor).toHaveBeenLastCalledWith(12);
  expect(panel.textContent).toContain('Conflict 2 of 2');
  for (const choice of ['mine', 'external', 'both']) {
    click('Keep ' + choice);
    expect(choose).toHaveBeenLastCalledWith(9, choice);
  }
  click('Previous');
  expect(panel.textContent).toContain('Conflict 1 of 2');
  show([]);
  expect(panel.isConnected).toBe(false);
  block.remove();
});

it('accepts only versioned choices at the host boundary', () => {
  const request = { type: 'resolveMerge', id: 1, version: 3, choice: 'both' };
  expect(isResolveMerge(request)).toBe(true);
  for (const bad of [null, { ...request, choice: 'anything' }, { ...request, version: NaN }, { ...request, id: '1' }]) {
    expect(isResolveMerge(bad)).toBe(false);
  }
});
