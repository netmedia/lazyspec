// View settings apply to the editor and each box that reserves minimap space.
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../protocol';
import { applyPaneLayout, applySettings, mountMinimapRoom, syncDiagramRoom } from './settings';

vi.mock('./bridge', () => ({ post: vi.fn() }));

afterEach(() => {
  document.body.replaceChildren();
  for (const attr of document.body.getAttributeNames()) document.body.removeAttribute(attr);
});

it('applies page width and fit-to-pane on the editor', () => {
  const host = document.createElement('main');
  host.id = 'editor';
  document.body.append(host);
  applySettings({ ...DEFAULT_SETTINGS, pageWidth: 'wide' });
  applyPaneLayout(true);
  expect(host.dataset.pageWidth).toBe('wide');
  expect(host.classList.contains('md-fit-pane')).toBe(true);
  applySettings({ ...DEFAULT_SETTINGS, pageWidth: 'narrow' });
  applyPaneLayout(false);
  expect(host.dataset.pageWidth).toBe('narrow');
  expect(host.classList.contains('md-fit-pane')).toBe(false);
});

it('keeps the minimap lane in sync through ruler replacement, removal and view teardown', async () => {
  document.body.innerHTML = `
    <main id="editor">
      <header class="md-top-row"></header>
      <div class="md-page"><div class="ProseMirror">
        <div class="md-mermaid-block"><div class="md-preview-surface"></div><div class="md-preview-actions"></div></div>
      </div></div>
    </main>
    <nav class="md-outline"></nav>
    <div class="md-minimap"></div>`;
  const minimap = document.querySelector<HTMLElement>('.md-minimap')!;
  const view = document.querySelector<HTMLElement>('.ProseMirror')!;
  const layout = mountMinimapRoom(minimap);
  const boxes = () => [document.body, ...document.querySelectorAll<HTMLElement>('.md-preview-actions, .md-preview-surface, .md-top-row, .md-outline')];
  const rooms = () => new Set(boxes().map(box => box.dataset.mdMinimapRoom));
  const offset = 'md-minimap-with-ruler';
  const ruler = document.createElement('div');
  ruler.className = 'md-change-ruler';
  try {
    layout.update(true);
    expect(rooms()).toEqual(new Set(['minimap']));
    document.body.append(ruler);
    await Promise.resolve();
    expect(rooms()).toEqual(new Set(['ruler']));
    expect(minimap.classList.contains(offset)).toBe(true);

    const replacement = ruler.cloneNode();
    ruler.replaceWith(replacement);
    await Promise.resolve();
    expect(rooms()).toEqual(new Set(['ruler']));
    const diagram = view.firstElementChild!.cloneNode(true) as HTMLElement;
    for (const part of diagram.children) part.removeAttribute('data-md-minimap-room');
    view.append(diagram);
    syncDiagramRoom(view);
    expect(rooms()).toEqual(new Set(['ruler']));

    layout.update(false);
    expect(rooms()).toEqual(new Set([undefined]));
    expect(minimap.classList.contains(offset)).toBe(true);
    layout.update(true);
    replacement.parentNode?.removeChild(replacement);
    await Promise.resolve();
    expect(rooms()).toEqual(new Set(['minimap']));
    expect(minimap.classList.contains(offset)).toBe(false);
  } finally {
    layout.dispose();
  }
  expect(rooms()).toEqual(new Set([undefined]));
});
