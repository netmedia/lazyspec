// View preferences accept only the supported width presets and actual booleans at the host boundary.
import { describe, expect, it } from 'vitest';
import { PAGE_WIDTH_PRESETS } from '../protocol';
import { webviewMessage } from './webviewMessage';

it('validates the flush revision and source line for switching to text', () => {
  expect(webviewMessage({ type: 'switchToText' })).toBe(true);
  expect(webviewMessage({ type: 'switchToText', line: 0, revision: 1 })).toBe(true);
  for (const value of [-1, 0.1, null, '1']) {
    expect(webviewMessage({ type: 'switchToText', line: value })).toBe(false);
    expect(webviewMessage({ type: 'switchToText', revision: value })).toBe(false);
  }
});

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
