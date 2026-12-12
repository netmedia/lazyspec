// The review bar's "checking" state: visible with a status while a proofread runs, actions only once there are suggestions.
import { describe, expect, it } from 'vitest';
import { mountReviewBar } from '../src/webview/croat/review';

const noop = () => {};
const bar = () => mountReviewBar({ acceptAll: noop, dismissAll: noop, step: noop, end: noop } as any, noop);

describe('review bar progress', () => {
  it('shows "Checking…" with no suggestions yet, actions hidden', () => {
    const b = bar();
    b.render(0, 0, true);
    expect(b.el.hidden).toBe(false);
    expect(b.el.querySelector('.md-croat-count')!.textContent).toBe('Checking…');
    expect(b.el.classList.contains('md-croat-bar-checking')).toBe(true);
    expect(b.el.classList.contains('md-croat-bar-empty')).toBe(true);
    b.destroy();
  });
  it('switches to the count when the check ends, and hides at zero', () => {
    const b = bar();
    b.render(0, 0, true);
    b.render(3, 3, false);
    expect(b.el.querySelector('.md-croat-count')!.textContent).toBe('3 suggestions');
    expect(b.el.classList.contains('md-croat-bar-checking')).toBe(false);
    b.render(0, 0, false);
    expect(b.el.hidden).toBe(true);
    b.destroy();
  });
});
