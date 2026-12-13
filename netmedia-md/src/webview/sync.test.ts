// Exercise scroll-line reporting through the host bridge, including frontmatter and scrolling below the editor.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import * as markdownIO from './markdown/markdown';
import { extensions } from './markdown/schema';
import { captureReadingPosition } from './reading/anchors';
import { reserveReadingOffset, revealSourceLine, setFrontmatter, startSync } from './sync';

const post = vi.hoisted(() => {
  const postMessage = vi.fn();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }));
  return postMessage;
});

it('reports the source line with logarithmic layout reads and reveals the corresponding block', () => {
  vi.useFakeTimers();
  const page = document.createElement('div');
  const editor = new Editor({ element: page, extensions: extensions() });
  try {
    startSync(editor, page, () => {}, () => {});
    const compose = vi.spyOn(markdownIO, 'composeBody');
    const original = '---\r\ntitle: Mixed\r\n---\r\nFirst\r\n\r\nSecond\n';
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'update', markdown: original, version: 1 } }));
    window.dispatchEvent(new Event('md-flush'));
    expect(compose).not.toHaveBeenCalled();
    expect(post.mock.calls.flat().filter(m => m.type === 'edit')).toEqual([]);
    expect(editor.can().undo()).toBe(false);
    const markdown = '---\ntitle: Test\n---\n' + Array.from({ length: 512 }, (_, i) => 'Block ' + i).join('\n\n');
    window.dispatchEvent(new MessageEvent('message', { data: { type: 'update', markdown, version: 2 } }));
    expect(compose).not.toHaveBeenCalled();
    const blocks = Array.from(editor.view.dom.children);
    let first = 410;
    const rects = blocks.map((block, i) => vi.spyOn(block, 'getBoundingClientRect')
      .mockImplementation(() => new DOMRect(0, (i - first) * 20 + 4, 200, 20)));
    const scroll = () => {
      window.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(120);
    };
    scroll();
    expect(post).toHaveBeenLastCalledWith({ type: 'scroll', line: 823 });
    expect(rects.reduce((n, rect) => n + rect.mock.calls.length, 0)).toBeLessThanOrEqual(10);
    setFrontmatter('---\ntitle: Test\nextra: line\n---\n');
    scroll();
    expect(post).toHaveBeenLastCalledWith({ type: 'scroll', line: 824 });
    first = blocks.length;
    post.mockClear();
    scroll();
    expect(post).not.toHaveBeenCalled();
    const target = blocks[410];
    target.scrollIntoView = vi.fn();
    revealSourceLine(824);
    expect(target.scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'start', behavior: 'instant' });
  } finally {
    editor.destroy();
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

it('reserves the saved offset in a pending diagram even when its block number has moved', () => {
  const editor = new Editor({ element: document.createElement('div'), extensions: extensions(),
    content: markdownIO.parse('```mermaid\nsequenceDiagram\nA->>B: Test\n```') });
  try {
    const diagram = editor.view.dom.firstElementChild!;
    vi.spyOn(diagram, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -1800, 800, 2800));
    const saved = captureReadingPosition(editor.view)!;
    expect(saved.offset).toBe(1800);
    editor.commands.insertContentAt(0, { type: 'paragraph', content: [{ type: 'text', text: 'New paragraph' }] });
    const moved = editor.view.dom.children[1];
    moved.classList.add('md-preview-block');
    const message = moved.appendChild(document.createElement('div'));
    message.className = 'md-preview-msg';
    message.dataset.pending = '';
    message.style.minBlockSize = 'min(35vh, 20rem)';
    vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    reserveReadingOffset(editor.view, saved);
    expect(message.style.minBlockSize).toContain('1801px');
  } finally { editor.destroy(); vi.restoreAllMocks(); }
});
