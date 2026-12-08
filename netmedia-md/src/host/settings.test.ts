// @vitest-environment node
// Tests host validation of view settings before they reach the webview.
import { describe, expect, it, vi } from 'vitest';
import { readViewSettings } from './settings';

const { get } = vi.hoisted(() => ({ get: vi.fn<(key: string) => unknown>() }));
vi.mock('vscode', () => ({ workspace: { getConfiguration: () => ({ get }) } }));

describe('blame hover delay', () => {
  it.each([
    [undefined, 4], ['3', 4], [NaN, 4], [Infinity, 4],
    [0, 1], [-10, 1], [1, 1], [2.5, 2.5], [30, 30], [40, 30],
  ])('reads %s as %s seconds', (value, expected) => {
    get.mockImplementation(key => key === 'blame.hoverDelay' ? value : undefined);
    expect(readViewSettings().blameHoverDelay).toBe(expected);
  });
});
