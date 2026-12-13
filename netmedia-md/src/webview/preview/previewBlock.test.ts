// Preview blocks reserve space before visibility and install only the current result.
import { Editor, Extension } from '@tiptap/core';
import { afterEach, expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { parse } from '../markdown/markdown';
import { previewBlock } from './previewBlock';

vi.hoisted(() => { vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage() {} })); });
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('draws the near block first and keeps its reservation until the render settles', async () => {
  let intersect!: (entries: { target: Element; isIntersecting: boolean }[]) => void;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof intersect, options: IntersectionObserverInit) {
      if (options?.rootMargin === '1200px 0px') intersect = callback;
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  let idle!: () => void;
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { idle = callback; return 1; });
  let finish!: (error: string) => void;
  const draw = vi.fn((_el: HTMLElement, node: { textContent: string }) =>
    new Promise<string>(resolve => { finish = resolve; }));
  const { plugin } = previewBlock({ name: 'mermaid', type: 'codeBlock', matches: () => true,
    showSource() {}, render: draw });
  const update = vi.fn();
  const editor = new Editor({ element: document.body.appendChild(document.createElement('div')),
    extensions: [...extensions(), Extension.create({ addProseMirrorPlugins: () => [plugin] })],
    content: parse('Before\n\n```mermaid\nfar\n```\n\n```mermaid\nnear\n```\n'), onUpdate: update });
  try {
    const [far, near] = editor.view.dom.querySelectorAll('.md-mermaid-block');
    const pending = near.querySelector<HTMLElement>('[data-pending]')!;
    expect(pending.style.minBlockSize).toBeTruthy();
    expect(draw).not.toHaveBeenCalled();
    intersect([{ target: far, isIntersecting: false }, { target: near, isIntersecting: true }]);
    expect(draw.mock.calls.map(([, node]) => node.textContent)).toEqual(['near']);
    expect(pending.style.minBlockSize).toBeTruthy();
    finish('test error');
    await Promise.resolve();
    expect(pending.hasAttribute('data-pending')).toBe(false);
    expect(pending.style.minBlockSize).toBe('');
    expect(far.querySelector('[data-pending]')).toBeTruthy();
    idle();
    expect(draw.mock.calls.map(([, node]) => node.textContent)).toEqual(['near', 'far']);
    expect(update).not.toHaveBeenCalled();
  } finally { editor.destroy(); }
});
