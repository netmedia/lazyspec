// Git-only comparisons are labelled even when opening the working document would be possible.
import { expect, it, vi } from 'vitest';
import type { HostMessage } from '../../protocol';
import { mountCompare } from './view';

vi.hoisted(() => {
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: vi.fn() }));
});

it('shows the Git history label only when both sides are Git revisions', () => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  const host = document.body.appendChild(document.createElement('main'));
  const send = (data: HostMessage) => window.dispatchEvent(new MessageEvent('message', { data }));
  const message = {
    type: 'compareDocument', original: 'Old text', modified: 'New text', originalBase: '',
    modifiedBase: '', syncScroll: true, autoJump: false, canOpenDocument: true,
  } as const;
  try {
    mountCompare(host);
    const label = host.querySelector<HTMLElement>('header .md-compare-history-label')!;
    send({ ...message, gitOnly: true, modifiedLabel: 'Staged · read-only' });
    expect(label.hidden).toBe(false);
    expect(label.textContent).toBe('From Git · read-only');
    send({ ...message, gitOnly: false });
    expect(label.hidden).toBe(true);
    expect(host.querySelector('.md-compare-word-added')?.textContent).toBe('New');
    send({ ...message, gitOnly: true, canOpenDocument: false, modifiedLabel: 'Commit · abc1234 · read-only' });
    expect(label.hidden).toBe(false);
    send({ type: 'compareError', message: 'Comparison unavailable' });
    expect(label.hidden).toBe(true);
  } finally {
    host.remove();
    vi.unstubAllGlobals();
  }
});
