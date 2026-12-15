// Verify the platform hints in the visual diagram toolbar, help panel and text editor.
import { expect, it, vi } from 'vitest';
import { openDiagramEditor } from './index';

it.each([
  ['MacIntel', '⌘K', '⌘.', '⌘↵', '⌘S', '⌘Z', '⇧↵'],
  ['Win32', 'Ctrl+K', 'Ctrl+.', 'Ctrl+Enter', 'Ctrl+S', 'Ctrl+Z', 'Shift+Enter'],
])('shows diagram shortcuts on %s', async (platform, ask, tools, draw, save, undo, decision) => {
  const stub = vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  const viewport = document.body.appendChild(document.createElement('div'));
  const editor = openDiagramEditor('flowchart TD\n    a[First] --> b[Second]', {
    onText: vi.fn(), undo: vi.fn(), redo: vi.fn(), done: vi.fn(), source: vi.fn(),
  }, viewport);
  viewport.append(editor.dom);
  try {
    await Promise.resolve();
    expect(viewport.querySelector('.md-dg-ask')?.textContent).toBe(`Ask ${ask}`);
    expect(viewport.querySelector('.md-dg-tools-toggle')?.getAttribute('aria-label')).toContain(`(${tools})`);
    expect(viewport.querySelector('.md-dg-words button.md-dg-primary')?.getAttribute('aria-label')).toContain(`(${draw})`);
    viewport.querySelector<HTMLButtonElement>('.md-dg-help-btn')?.click();
    const keys = Array.from(viewport.querySelectorAll('.md-dg-help kbd'), key => key.textContent);
    expect(keys).toEqual(expect.arrayContaining([save, undo, decision]));
  } finally {
    editor.destroy();
    viewport.remove();
    stub.mockRestore();
  }
});
