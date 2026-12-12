// Standalone link box: its own .md-link-prompt root with theme classes, styles injected once and scoped to that root.
// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

// jsdom has no CSSStyleSheet.replaceSync and vitest loads .css as empty text: the scoping itself is embeddedStyles' job
// (the built dist/linkPrompt.js carries the rules); here only the root it scopes to is checked.
const scoped = vi.hoisted(() => vi.fn((css: string, root: string) => `/* ${root} */${css}`));
vi.mock('../src/webview/embeddedStyles', () => ({ embeddedStyles: scoped }));
import { openLinkPrompt } from '../src/webview/linkPromptEntry';

afterEach(() => { document.body.innerHTML = ''; document.head.innerHTML = ''; });

describe('linkPromptEntry', () => {
  it('mounts in its own root, injects scoped styles once, and removes the root when done', () => {
    const done = vi.fn();
    const a = openLinkPrompt({ anchorRect: { left: 0, bottom: 0 }, targets: [{ title: 'A', detail: 'a.md', href: 'a' }], dark: true, done });
    const root = a.element.parentElement!;
    expect(root.className).toBe('md-link-prompt md-theme-colors vscode-dark');
    openLinkPrompt({ anchorRect: { left: 0, bottom: 0 }, dark: false, done: vi.fn() }).close();
    expect(document.head.querySelectorAll('style#md-link-prompt-styles')).toHaveLength(1);
    expect(scoped).toHaveBeenCalledOnce();
    expect(scoped.mock.calls[0][1]).toBe('.md-link-prompt');
    a.element.querySelector('input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(done).toHaveBeenCalledWith(null, undefined);
    expect(root.isConnected).toBe(false);
    expect(document.querySelector('.md-link-prompt')).toBeNull();
  });
});
