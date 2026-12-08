// View preferences accept only the supported width presets and actual booleans at the host boundary.
import { describe, expect, it } from 'vitest';
import { PAGE_WIDTH_PRESETS } from '../protocol';
import { webviewMessage } from './webviewMessage';

describe('view preference messages', () => {
  it('validates each width preset', () => {
    for (const width of PAGE_WIDTH_PRESETS) expect(webviewMessage({ type: 'setPageWidth', width })).toBe(true);
    expect(webviewMessage({ type: 'setPageWidth', width: 'auto' })).toBe(false);
  });

  it.each(['setReadingMode', 'setParagraphFocus'])('validates %s', type => {
    for (const enabled of [true, false]) expect(webviewMessage({ type, enabled })).toBe(true);
    for (const enabled of [undefined, null, 1, 'false', {}]) expect(webviewMessage({ type, enabled })).toBe(false);
  });
});
