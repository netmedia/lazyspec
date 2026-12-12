// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { plainLine, linkLine } from '../src/shared/backlinkSnippet';

vi.mock('../src/webview/bridge', () => ({ post: vi.fn(), listBacklinks: vi.fn(async () => []) }));

describe('backlink snippet', () => {
  it('strips link syntax and truncates', () => {
    expect(plainLine('- See [the plan](plan.md) and ![img](a.png) now')).toBe('See the plan and img now');
    expect(plainLine('x'.repeat(300)).length).toBe(160);
  });
  it('finds the linking line', () => {
    const t = 'Intro\nRead [notes](../a/notes.md#x) here\n';
    expect(linkLine(t, '/w/b', '/w/a/notes.md')).toBe('Read notes here');
    expect(linkLine(t, '/w/b', '/w/a/other.md')).toBe('');
  });
});

describe('backlinks footer', () => {
  it('renders rows, hides on zero, textContent only', async () => {
    const { render } = await import('../src/webview/backlinks/backlinks');
    const { post } = await import('../src/webview/bridge');
    const s = document.createElement('section');
    render(s, [{ title: '<b>T</b>', detail: 'a/b.md', href: 'b.md', snippet: 's' }]);
    expect(s.hidden).toBe(false);
    expect(s.querySelector('h2')!.textContent).toBe('Linked from 1 page');
    expect(s.querySelector('b')).toBeNull();
    (s.querySelector('button') as HTMLButtonElement).click();
    expect(post).toHaveBeenCalledWith({ type: 'openLink', href: 'b.md' });
    render(s, []);
    expect(s.hidden).toBe(true);
  });
});
