// @vitest-environment node
// Tests host validation of view settings before they reach the webview.
import { describe, expect, it, vi } from 'vitest';
import { readViewSettings } from './settings';

const { get, inspect } = vi.hoisted(() => ({ get: vi.fn<(key: string) => unknown>(), inspect: vi.fn<(key: string) => unknown>() }));
vi.mock('vscode', () => ({ workspace: { getConfiguration: () => ({ get, inspect }) } }));

describe('blame hover delay', () => {
  it.each([
    [undefined, 4], ['3', 4], [NaN, 4], [Infinity, 4],
    [0, 1], [-10, 1], [1, 1], [2.5, 2.5], [30, 30], [40, 30],
  ])('reads %s as %s seconds', (value, expected) => {
    get.mockImplementation(key => key === 'blame.hoverDelay' ? value : undefined);
    expect(readViewSettings().blameHoverDelay).toBe(expected);
  });
});

describe('reading font', () => {
  it('starts with the system font (Segoe UI) on Windows and Atkinson on macOS', () => {
    get.mockImplementation(key => key === 'font' ? 'atkinson' : undefined);
    inspect.mockReturnValue({ defaultValue: 'atkinson' });
    expect(readViewSettings('win32').font).toBe('system');
    expect(readViewSettings('darwin').font).toBe('atkinson');
  });
  it('keeps a font the user picked, Atkinson included', () => {
    get.mockImplementation(key => key === 'font' ? 'atkinson' : undefined);
    inspect.mockReturnValue({ defaultValue: 'atkinson', globalValue: 'atkinson' });
    expect(readViewSettings('win32').font).toBe('atkinson');
  });
});
