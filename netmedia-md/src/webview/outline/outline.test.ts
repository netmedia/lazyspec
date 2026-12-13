// Outline geometry, highlighting and the local state of diagram controls.
import { Editor, Node as TiptapNode } from '@tiptap/core';
import { afterEach, expect, it, vi } from 'vitest';
import { showChanges, TrackChanges } from '../changes/plugin';
import type { Change } from '../changes/types';
import { parse } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { OutlineExtension } from './outline';

vi.mock('../bridge', () => ({ post: vi.fn() }));

const Diagram = TiptapNode.create({
  name: 'testDiagram',
  group: 'block',
  atom: true,
  addNodeView: () => () => {
    const dom = document.createElement('div');
    dom.className = 'md-mermaid-block';
    const actions = document.createElement('div');
    actions.className = 'md-preview-actions';
    dom.append(actions);
    return { dom, ignoreMutation: () => true };
  },
});

let editor: Editor;
afterEach(() => {
  editor.destroy();
  document.body.removeAttribute('data-md-page-scrolling');
  document.body.replaceChildren();
  Reflect.deleteProperty(document, 'scrollingElement');
  Reflect.deleteProperty(document, 'fonts');
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function mount(markdown = 'Intro ![photo](photo.png)\n\n# Hidden\n\n# First\n\n# Second\n\n# Third\n\n# Last\n\n# Collapsed') {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  const scroller = document.documentElement;
  Object.defineProperty(document, 'scrollingElement', { configurable: true, value: scroller });
  vi.spyOn(scroller, 'scrollHeight', 'get').mockReturnValue(1200);
  vi.spyOn(scroller, 'clientHeight', 'get').mockReturnValue(400);
  const fonts = new EventTarget();
  Object.defineProperty(document, 'fonts', { configurable: true, value: fonts });
  vi.stubGlobal('scrollY', 0);
  scroller.scrollTop = 0;
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({ element, extensions: [...extensions(), TrackChanges, OutlineExtension, Diagram],
    content: parse(markdown) });
  const offsets: (number | null)[] = [null, 100, 400, 400, 1150, null];
  const rects = Array.from(element.querySelectorAll('h1, h2, h3, h4'), (h, i) =>
    vi.spyOn(h, 'getClientRects').mockImplementation(() => {
      const top = offsets[i];
      const boxes = top === null ? [] : [new DOMRect(0, top - window.scrollY, 500, 32)];
      return Object.assign(boxes, { item: (n: number) => boxes[n] ?? null });
    }));
  vi.advanceTimersToNextFrame(); // draw rows
  vi.advanceTimersToNextFrame(); // measure and highlight
  const active = () => document.querySelector('.md-outline-row[aria-current="location"]')?.textContent;
  const scroll = (y: number) => {
    vi.stubGlobal('scrollY', y);
    scroller.scrollTop = y;
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersToNextFrame();
    return active();
  };
  return { offsets, rects, active, scroll, fonts, element };
}

it('preserves the 96px trigger, ties, hidden headings and the two-pixel end rule without measuring on scroll', () => {
  const { active, scroll, rects } = mount();
  expect(active()).toBe('First');
  const scroller = document.documentElement;
  const height = vi.spyOn(scroller, 'scrollHeight', 'get').mockClear();
  const viewport = vi.spyOn(scroller, 'clientHeight', 'get').mockClear();
  const lookup = vi.spyOn(editor.view, 'nodeDOM');
  rects.forEach(rect => rect.mockClear());
  expect(scroll(303)).toBe('First');
  expect(scroll(304)).toBe('Third');
  expect(scroll(797)).toBe('Third');
  expect(scroll(798)).toBe('Last');
  expect(scroll(0)).toBe('First');
  expect(lookup).not.toHaveBeenCalled();
  expect(height).not.toHaveBeenCalled();
  expect(viewport).not.toHaveBeenCalled();
  rects.forEach(rect => expect(rect).not.toHaveBeenCalled());
});

const nested = '# Report\n\n## Audit\n\n### Café\n\n#### Résumé\n\n## Review\n\n### Šablona\n\n### Draft';
const outlineRow = (title: string) => document.querySelector<HTMLButtonElement>(`.md-outline-row[title="${title}"]`)!;
const press = (target: EventTarget, key: string, modifiers: KeyboardEventInit = {}) =>
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers }));

it('filters accents and case, keeps ancestors, and routes only keys the panel uses', () => {
  const { element, scroll } = mount(nested);
  scroll(304);
  const toggle = document.querySelector<HTMLButtonElement>('.md-outline-toggle')!;
  toggle.click();
  const input = document.querySelector<HTMLInputElement>('.md-outline-filter input')!;
  const visible = (title: string) => !outlineRow(title).closest('[hidden]');
  const review = document.querySelector<HTMLButtonElement>('[aria-label="Expand Review"]')!;
  expect(document.querySelector('.md-outline-progress')?.textContent).toBe('38% · 7 sections');
  expect(outlineRow('Café').parentElement?.classList.contains('md-outline-ancestor')).toBe(true);
  expect(visible('Résumé')).toBe(true);
  expect(visible('Šablona')).toBe(false);
  expect(outlineRow('Review').textContent).toBe('Review+2');
  review.click();
  expect(visible('Šablona')).toBe(true);
  review.click();
  input.value = 'SABLONA';
  input.focus();
  input.dispatchEvent(new Event('input'));
  expect(['Report', 'Audit', 'Café', 'Résumé', 'Review', 'Šablona', 'Draft'].filter(visible))
    .toEqual(['Report', 'Review', 'Šablona']);
  const shell = vi.fn();
  window.addEventListener('keydown', shell);
  try {
    press(input, 'q');
    press(input, 'ArrowDown');
    expect(document.activeElement).toBe(outlineRow('Report'));
    press(outlineRow('Report'), 'ArrowDown');
    expect(document.activeElement).toBe(outlineRow('Review'));
    press(outlineRow('Review'), 'ArrowDown');
    expect(document.activeElement).toBe(outlineRow('Šablona'));
    expect(shell).not.toHaveBeenCalled();
    press(input, 'k', { metaKey: true });
    press(element.querySelector('.ProseMirror')!, 'q');
    expect(shell).toHaveBeenCalledTimes(2);
    press(outlineRow('Šablona'), 'Escape');
    expect(input.value).toBe('');
    expect(document.activeElement).toBe(input);
    expect(visible('Šablona')).toBe(false);
    press(input, 'Escape');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(toggle);
  } finally {
    window.removeEventListener('keydown', shell);
  }
});

it('updates section dots and the total on metadata-only changes, respecting section boundaries', () => {
  const { rects } = mount(nested);
  const positions = new Map<string, number>();
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') positions.set(node.textContent, pos);
  });
  const change = (title: string, kind: Change['kind'], end?: string): Change => ({
    id: positions.get(title)!, kind, from: positions.get(title)!, to: positions.get(end ?? title)!,
    inserted: [], removed: [], lines: { from: 1, to: 1 },
  });
  const tone = (title: string) => outlineRow(title).querySelector<HTMLElement>('.md-outline-dot')?.dataset.tone;
  const count = () => document.querySelector('.md-outline-foot span:last-child')?.textContent;
  rects.forEach(rect => rect.mockClear());
  showChanges(editor, [change('Café', 'added', 'Review'), change('Draft', 'removed')], undefined, () => {});
  vi.advanceTimersToNextFrame();
  expect(tone('Report')).toBe('changed');
  expect(tone('Audit')).toBe('added');
  expect(tone('Résumé')).toBe('added');
  expect(tone('Review')).toBe('removed');
  expect(tone('Šablona')).toBeUndefined();
  expect(count()).toBe('2 changes');
  showChanges(editor, [], undefined, () => {});
  vi.advanceTimersToNextFrame();
  expect(tone('Report')).toBeUndefined();
  expect(count()).toBe('');
  rects.forEach(rect => expect(rect).not.toHaveBeenCalled());
});

it('refreshes offsets after reflow and edits that keep the same outline rows', () => {
  const { active, scroll, offsets, fonts, element } = mount();
  expect(scroll(304)).toBe('Third');
  offsets[3] = 550;
  fonts.dispatchEvent(new Event('loadingdone'));
  vi.advanceTimersToNextFrame();
  expect(active()).toBe('Second');
  offsets[2] = 500;
  window.dispatchEvent(new Event('md-settings'));
  vi.advanceTimersToNextFrame();
  expect(active()).toBe('First');
  offsets[2] = 399;
  element.querySelector('img')!.dispatchEvent(new Event('load'));
  vi.advanceTimersToNextFrame();
  expect(active()).toBe('Second');
  offsets[3] = 350;
  window.dispatchEvent(new Event('resize'));
  vi.advanceTimersToNextFrame();
  expect(active()).toBe('Third');
  expect(scroll(302)).toBe('First'); // a higher heading in a later cell still follows its predecessor
  const row = document.querySelector('.md-outline-row.cur');
  offsets[2] = 300;
  editor.view.dispatch(editor.state.tr.insertText('longer ', 1));
  vi.advanceTimersToNextFrame();
  vi.advanceTimersToNextFrame();
  expect(active()).toBe('Third');
  expect(row?.isConnected).toBe(true);
});

it('keeps new diagram controls quiet until both the outline and page scrolling are inactive', async () => {
  const { element } = mount();
  const button = document.querySelector<HTMLButtonElement>('.md-outline-toggle')!;
  const allQuiet = () => [...element.querySelectorAll('.md-preview-actions')]
    .map(actions => actions.hasAttribute('data-md-preview-quiet'));
  editor.commands.insertContent({ type: 'testDiagram' });
  expect(allQuiet()).toEqual([false]);
  button.click();
  expect(allQuiet()).toEqual([true]);
  document.body.setAttribute('data-md-page-scrolling', '');
  await Promise.resolve();
  button.click();
  editor.commands.insertContent({ type: 'testDiagram' });
  expect(allQuiet()).toEqual([true, true]);
  document.body.removeAttribute('data-md-page-scrolling');
  await Promise.resolve();
  expect(allQuiet()).toEqual([false, false]);
});
