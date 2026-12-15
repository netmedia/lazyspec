// Verify the disk notice is accessible, stable across revisions, and forwards explicit actions.
import { expect, it, vi } from 'vitest';
import { isDiskChangeResponse } from '../../protocol';
import { diskChangeBanner } from './banner';

it('shows one notice without shifting focus and sends actions for the latest disk revision', () => {
  const host = document.createElement('main'), page = document.createElement('article');
  const editor = document.createElement('textarea'), respond = vi.fn();
  page.append(editor);
  host.append(page);
  document.body.append(host);
  try {
    editor.focus();
    const show = diskChangeBanner(page, respond);
    const status = host.querySelector('[role="status"]')!;
    const banner = page.previousElementSibling!;
    const actions = banner.querySelector('.md-disk-actions')!;
    expect(actions.hasAttribute('hidden')).toBe(true);
    show({ type: 'diskChange', notice: 1, count: 1 });
    expect(status.textContent).toBe('The file was changed on disk · 1 change');
    expect(document.activeElement).toBe(editor);
    const [merge, compare, keep, close] = actions.querySelectorAll('button');
    expect([merge.textContent, compare.textContent, keep.textContent]).toEqual(['Merge', 'Compare', 'Keep mine']);
    expect(close.getAttribute('aria-label')).toBe('Close disk change banner');
    expect(merge.classList.contains('md-disk-primary')).toBe(true);
    compare.focus();
    show({ type: 'diskChange', notice: 2, count: 2 });
    show({ type: 'diskChange', notice: 1, count: 0 });
    expect(status.textContent).toBe('The file was changed on disk · 2 changes');
    expect(document.activeElement).toBe(compare);
    for (const button of [merge, compare, keep, close]) button.click();
    expect(respond.mock.calls).toEqual([['merge', 2], ['compare', 2], ['keepMine', 2], ['close', 2]]);
    const keydown = vi.fn();
    host.addEventListener('keydown', keydown);
    compare.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    compare.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true }));
    expect(keydown).not.toHaveBeenCalled();
    compare.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    expect(keydown).toHaveBeenCalledOnce();
    show({ type: 'diskChange', notice: 2, count: 0 });
    expect(actions.hasAttribute('hidden')).toBe(true);
    expect(status.textContent).toBe('');
  } finally { host.remove(); }
});

it('accepts only versioned disk notice actions at the host boundary', () => {
  const request = { type: 'respondToDiskChange', notice: 2, baseVersion: 4, action: 'merge' };
  expect(isDiskChangeResponse(request)).toBe(true);
  for (const invalid of [null, { ...request, action: 'other' }, { ...request, notice: NaN }, { ...request, baseVersion: '4' }]) {
    expect(isDiskChangeResponse(invalid)).toBe(false);
  }
});
