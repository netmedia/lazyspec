// Verify shortcut labels and keyboard matching for both host platforms.
import { afterEach, expect, it, vi } from 'vitest';
import { ariaShortcut, isMac, matchesShortcut, shortcutLabel } from './shortcuts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it.each([
  ['MacIntel', { metaKey: true }, '⌥⌘M', 'Meta+Alt+M', '⌥⌘K', '⌥⇧⌘K', '⌥⌘J', '⌥⌘L', '⌘.'],
  ['Win32', { ctrlKey: true }, 'Ctrl+Alt+M', 'Control+Alt+M', 'Ctrl+Alt+K', 'Ctrl+Shift+Alt+K', 'Ctrl+Alt+J', 'Ctrl+Alt+L', 'Ctrl+.'],
] as const)('labels and matches shortcuts on %s', (platform, mod, comment, aria, toggle, add, previous, next, lightbulb) => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  expect(shortcutLabel('comment')).toBe(comment);
  expect(ariaShortcut('comment')).toBe(aria);
  expect(shortcutLabel('toggle')).toBe(toggle);
  expect(shortcutLabel('add')).toBe(add);
  expect(shortcutLabel('previous')).toBe(previous);
  expect(shortcutLabel('next')).toBe(next);
  expect(shortcutLabel('lightbulb')).toBe(lightbulb);

  const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { ...mod, altKey: true, code: 'KeyM', ...init });
  expect(matchesShortcut(key({ key: 'µ' }), 'comment')).toBe(true);
  expect(matchesShortcut(key({ key: 'm', code: 'KeyZ' }), 'comment')).toBe(true);
  expect(matchesShortcut(key({ key: 'z' }), 'comment')).toBe(false);
  expect(matchesShortcut(key({ key: ';' }), 'comment')).toBe(false);
  expect(shortcutLabel('Control+Shift+Alt+Meta+K')).toBe(platform === 'MacIntel' ? '⌃⌥⇧⌘K' : 'Ctrl+Shift+Alt+Meta+K');
  expect(matchesShortcut(key({ shiftKey: true }), 'comment')).toBe(false);
  expect(matchesShortcut(key({ ctrlKey: true, metaKey: true }), 'comment')).toBe(false);
  expect(matchesShortcut(key({ isComposing: true }), 'comment')).toBe(false);
  const altGraph = key({});
  vi.spyOn(altGraph, 'getModifierState').mockImplementation(name => name === 'AltGraph');
  expect(matchesShortcut(altGraph, 'comment')).toBe(false);
});

it('prefers the user agent platform hint and falls back to navigator.platform', () => {
  vi.stubGlobal('navigator', { platform: 'MacIntel', userAgentData: { platform: 'Windows' } });
  expect(isMac()).toBe(false);
  vi.stubGlobal('navigator', { platform: 'Win32', userAgentData: { platform: 'macOS' } });
  expect(isMac()).toBe(true);
  vi.stubGlobal('navigator', { platform: 'MacIntel' });
  expect(isMac()).toBe(true);
});
