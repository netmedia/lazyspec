// Tests exact source-line mapping, block history ordering and display-only annotations.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NodeSelection } from '@tiptap/pm/state';
import { Editor } from '@tiptap/core';
import { DEFAULT_SETTINGS, type LineAuthor } from '../../protocol';
import { extensions } from '../markdown/schema';
import { composeBody, parse, sourceMap, splitFrontmatter } from '../markdown/markdown';
import { TrackChanges } from './plugin';
import { blameBlocks, blockAt, blockAuthors } from './blameBlocks';
import { blameTooltipPosition } from './blameTooltip';
import { mountBlame } from './blame';
import { onBlame, onHostMessage, post } from '../bridge';
import { sourceProjection } from '../sync';

vi.mock('../bridge', () => ({ post: vi.fn(), onBlame: vi.fn(), onHostMessage: vi.fn() }));
vi.mock('../sync', () => ({ sourceProjection: vi.fn() }));
const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture(source: string) {
  const { body } = splitFrontmatter(source);
  const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(body) });
  editors.push(editor);
  const doc = editor.state.doc;
  const map = sourceMap(body, doc);
  const { text, starts } = composeBody(doc, map);
  const blocks = blameBlocks(doc, source, { body: text, starts }, text => editor.markdown!.instance.lexer(text));
  return { editor, doc, map, blocks };
}
const author = (line: number, date: string, name: string, commit: string | null = name): LineAuthor =>
  ({ line, date, author: name, commit, summary: 'Commit ' + name });

describe('block blame', () => {
  it('uses source lines, including frontmatter, soft line breaks and code fences', () => {
    const { blocks } = fixture('---\nx: 1\n---\n\n# Heading\n\nFirst line\nsecond line\n\n```ts\nlet x = 1\n```\n');
    expect(blocks.map(b => b.lines)).toEqual([{ from: 5, to: 5 }, { from: 7, to: 8 }, { from: 10, to: 12 }]);
    const old = author(7, '2025-01-01T00:00:00Z', 'Ana');
    const recent = author(8, '2026-01-01T00:00:00Z', 'Bob');
    const result = blockAuthors(blocks[1], [recent, old, author(9, '2027-01-01T00:00:00Z', 'Other')]);
    expect(result).toEqual({ latest: recent, first: old });
    const changed = author(8, '', 'You', null);
    expect(blockAuthors(blocks[1], [old, changed])).toEqual({ latest: changed, first: old });
    expect(blockAuthors(blocks[1], [changed])).toEqual({ latest: changed, first: undefined });
  });

  it('chooses list items, nested lists, task items, table rows and quote paragraphs', () => {
    const { doc, blocks } = fixture('- Parent\n  - Nested\n  - Second\n- Last\n\n- [ ] Todo\n- [x] Done\n\n| A | B |\n| --- | --- |\n| C | D |\n\n> Quote\n>\n> Next\n');
    const expected = new Map([['Parent', 1], ['Nested', 2], ['Second', 3], ['Last', 4], ['Todo', 6], ['Done', 7], ['A', 9], ['C', 11], ['Quote', 13], ['Next', 15]]);
    doc.descendants((node, pos) => {
      if (!node.isText || !expected.has(node.text!)) return;
      const block = blockAt(blocks, pos);
      expect(block?.lines.from, node.text).toBe(expected.get(node.text!));
      expected.delete(node.text!);
    });
    expect(expected.size).toBe(0);
  });

  function mount(source: string, lines: LineAuthor[]) {
    vi.useFakeTimers();
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
    const { editor, doc, map, blocks } = fixture(source);
    const { text, starts } = composeBody(doc, map);
    vi.mocked(sourceProjection).mockReturnValue({ source, body: text, starts, prefix: 0, crlf: false, flush: () => {} });
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue(new DOMRect(100, 100, 0, 20));
    vi.spyOn(editor.view.dom, 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 0, 500, 600));
    vi.spyOn(document.documentElement, 'clientWidth', 'get').mockReturnValue(600);
    editor.isFocused = true;
    mountBlame(editor);
    vi.mocked(onBlame).mock.calls.at(-1)![0]({ type: 'blame', source, lines });
    const hover = (pos: number, x = 100, y = 100) => {
      vi.spyOn(editor.view, 'posAtCoords').mockReturnValue({ pos, inside: 0 });
      editor.view.dom.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }));
    };
    return { editor, doc, map, blocks, hover };
  }

  const tooltip = () => document.body.querySelector<HTMLElement>('.md-blame-annotation');
  const card = () => document.body.querySelector<HTMLElement>('.md-blame-card');
  const press = (key: string, altKey = false) => {
    const event = new KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true });
    window.dispatchEvent(event);
    return event;
  };

  it('ignores caret moves, waits for pointer rest and opens commit/details', async () => {
    const { editor, doc, blocks, hover } = mount('First paragraph.\n\nLast paragraph.\n', [
      author(1, '2025-01-01', 'Ana', 'abcdef123'), author(3, '2026-01-01', 'Bob'),
    ]);
    editor.commands.setTextSelection(blocks[1].anchor);
    await Promise.resolve();
    await vi.advanceTimersByTimeAsync(5000);
    expect(tooltip()).toBeNull();
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(doc, blocks[0].from)));
    await vi.advanceTimersByTimeAsync(5000);
    expect(tooltip()).toBeNull();
    editor.commands.setTextSelection(blocks[1].anchor);
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(3000);
    hover(blocks[0].anchor + 1, 110);
    await vi.advanceTimersByTimeAsync(3999);
    expect(tooltip()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(tooltip()?.textContent).toContain('Ana');
    expect(document.body.querySelectorAll('.md-blame-annotation')).toHaveLength(1);
    expect(tooltip()?.children[0].querySelector('strong')?.textContent).toBe('Ana');
    expect(tooltip()?.querySelector<HTMLElement>('.md-blame-date')?.title).toBe(new Date('2025-01-01').toLocaleString());
    expect(tooltip()?.children[1].textContent).toBe('Commit Ana');
    expect(tooltip()?.children[2].querySelector('button')?.textContent).toBe('abcdef1');
    editor.view.dom.dispatchEvent(new MouseEvent('mouseleave', { relatedTarget: tooltip() }));
    tooltip()?.dispatchEvent(new MouseEvent('mouseenter'));
    await vi.advanceTimersByTimeAsync(500);
    expect(tooltip()).not.toBeNull();
    tooltip()?.querySelector<HTMLButtonElement>('button')?.click();
    expect(post).toHaveBeenCalledWith({ type: 'changesOpenCommit', commit: 'abcdef123' });
    tooltip()?.querySelector<HTMLButtonElement>('button:last-child')?.click();
    expect(card()?.textContent).toContain('Last updated by Ana');
    expect(card()?.textContent).toContain('First added by Ana');
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(card()).toBeNull();
    expect(tooltip()).toBeNull();
    editor.isFocused = true;
    expect(press('Enter', true).defaultPrevented).toBe(true);
    expect(card()?.textContent).toContain('Last updated by Bob');
    expect(tooltip()?.contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Open commit Bob');
    expect(editor.state.doc.eq(doc)).toBe(true);
  });

  it('dismisses the passive tooltip with Close or Escape without consuming an idle Escape', async () => {
    const { blocks, hover } = mount('First paragraph.\n', [author(1, '2025-01-01', 'Ana')]);
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(5000);
    const close = tooltip()?.querySelector<HTMLButtonElement>('[aria-label="Close"]');
    expect(close).not.toBeNull();
    close?.click();
    expect(tooltip()).toBeNull();
    expect(press('Escape').defaultPrevented).toBe(false);
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(5000);
    expect(tooltip()).not.toBeNull();
    expect(press('Escape').defaultPrevented).toBe(true);
    expect(tooltip()).toBeNull();
  });

  it('uses the hovered selection line and opens the full card on Details', async () => {
    const { editor, doc, hover } = mount('First line\nSecond line\nThird line\n', [
      author(1, '2027-01-01', 'Outside'), author(2, '2025-01-01', 'Ana'), author(3, '2026-01-01', 'Bob'),
    ]);
    editor.commands.setTextSelection({ from: 12, to: 32 });
    await Promise.resolve();
    hover(15);
    await vi.advanceTimersByTimeAsync(5000);
    expect(tooltip()?.textContent).toContain('Bob');
    expect(tooltip()?.textContent).not.toContain('Outside');
    expect(editor.view.coordsAtPos).toHaveBeenCalledWith(15, -1);
    expect(card()).toBeNull();
    tooltip()?.querySelector<HTMLButtonElement>('button:last-child')?.click();
    expect(card()?.textContent).toContain('2 commits touched this selection');
    expect(card()?.textContent).toContain('Last changed by Bob');
    expect(card()?.textContent).not.toContain('Outside');
    expect(card()?.querySelectorAll('.md-blame-commit button')).toHaveLength(2);
    expect(editor.state.doc.eq(doc)).toBe(true);
  });

  it('shows the uncommitted label, Details and Close for unsaved lines', async () => {
    const { blocks, hover } = mount('New paragraph.\n', [author(1, '', 'You', null)]);
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(5000);
    expect(tooltip()?.textContent).toContain('You · not committed yet');
    expect(tooltip()?.querySelectorAll('button')).toHaveLength(2);
    expect(tooltip()?.querySelector('[aria-label="Close"]')).not.toBeNull();
    expect(tooltip()?.querySelector('button')?.textContent).toBe('Details');
  });

  it('honors the configured delay and cancels pending or shown tooltips on scroll and selection changes', async () => {
    const { editor, blocks, hover } = mount('First paragraph.\n\nSecond paragraph.\n', [
      author(1, '2025-01-01', 'Ana'), author(3, '2026-01-01', 'Bob'),
    ]);
    await Promise.resolve();
    const settings = vi.mocked(onHostMessage).mock.calls.at(-1)![0];
    settings({ type: 'settings', settings: { ...DEFAULT_SETTINGS, blameHoverDelay: 1 } });
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(999);
    expect(tooltip()).toBeNull();
    window.dispatchEvent(new Event('scroll'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(tooltip()).toBeNull();
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(1000);
    expect(tooltip()).not.toBeNull();
    window.dispatchEvent(new Event('scroll'));
    expect(tooltip()).toBeNull();
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(1000);
    editor.commands.setTextSelection(blocks[1].anchor);
    expect(tooltip()).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(tooltip()).toBeNull();
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(1000);
    press('a');
    expect(tooltip()).toBeNull();
    hover(blocks[0].anchor);
    settings({ type: 'settings', settings: { ...DEFAULT_SETTINGS, blameHoverDelay: 3 } });
    await vi.advanceTimersByTimeAsync(1000);
    expect(tooltip()).toBeNull();
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(2999);
    expect(tooltip()).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(tooltip()).not.toBeNull();
  });

  it('keeps the tooltip out of Markdown, JSON and the ProseMirror clipboard; hides on editing and leave', async () => {
    const current = 'First paragraph.\n\nLast paragraph.\n';
    const { editor, doc, map, blocks, hover } = mount(current, [author(1, '2025-01-01', 'Unique Author')]);
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(5000);
    expect(tooltip()?.textContent).toContain('Unique Author');
    expect(tooltip()?.getAttribute('role')).toBe('tooltip');
    expect(editor.view.dom.querySelector('.md-blame-annotation')).toBeNull();
    expect(editor.state.doc.toJSON()).toEqual(doc.toJSON());
    expect(composeBody(editor.state.doc, map).text).toBe(current);
    const { dom, text } = editor.view.serializeForClipboard(doc.slice(0, doc.content.size));
    expect(dom.textContent + text).not.toContain('Unique Author');
    expect(dom.querySelector('.md-blame-annotation')).toBeNull();
    expect(text).toContain('First paragraph.');
    editor.view.dom.dispatchEvent(new MouseEvent('mouseleave', { clientX: 100, clientY: 300 }));
    expect(tooltip()).toBeNull();
    hover(blocks[0].anchor);
    await vi.advanceTimersByTimeAsync(5000);
    expect(tooltip()).not.toBeNull();
    editor.view.dispatch(editor.state.tr.insertText('New ', 1));
    expect(tooltip()).toBeNull();
  });
});

describe('blame tooltip position', () => {
  const bounds = { left: 8, right: 900, top: 8, bottom: 300 };
  const column = { left: 250, right: 650, top: 0, bottom: 400 };
  const line = { left: 280, right: 280, top: 100, bottom: 120 };
  const size = { width: 200, height: 40 };
  it('prefers the right margin, then the left, without crossing the ruler bounds', () => {
    expect(blameTooltipPosition(line, line, column, bounds, size)).toEqual({ left: 658, top: 100 });
    expect(blameTooltipPosition(line, line, column, { ...bounds, right: 850 }, size)).toEqual({ left: 42, top: 100 });
  });
  it('places above the first line when neither margin fits, even for wrapped blocks', () => {
    const wide = { ...column, left: 40, right: 850 };
    const hovered = { ...line, top: 180, bottom: 200 };
    expect(blameTooltipPosition(line, hovered, wide, bounds, size)).toEqual({ left: 280, top: 52 });
  });
  it('falls below the hovered line at the top edge rather than clamping over it', () => {
    const wide = { ...column, left: 40, right: 850 };
    const first = { ...line, top: 10, bottom: 30 };
    expect(blameTooltipPosition(first, line, wide, bounds, size)).toEqual({ left: 280, top: 128 });
    expect(blameTooltipPosition(first, { ...line, bottom: 280 }, wide, bounds, size)).toBeUndefined();
  });
});
