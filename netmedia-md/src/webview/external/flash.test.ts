// Exercise external flash through the same sync messages that the webview receives from VS Code.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { onEditorUpdate, startSync } from '../sync';

const post = vi.hoisted(() => {
  const postMessage = vi.fn();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }));
  return postMessage;
});

it('flashes only newer external changes, coalesces marks and toast, and honors reduced motion', () => {
  vi.useFakeTimers();
  let reduced = false;
  let left = 100;
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reduced })));
  const page = document.body.appendChild(document.createElement('div'));
  const ed = new Editor({ element: page, extensions: extensions(), onUpdate: onEditorUpdate });
  const send = (data: object) => window.dispatchEvent(new MessageEvent('message', { data }));
  const update = (version: number, markdown: string, external?: true) => send({ type: 'update', version, markdown, external });
  const layer = () => document.querySelector('.md-external-layer');
  const message = () => document.querySelector('.md-toast.on');
  try {
    startSync(ed, page, () => {}, () => {});
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return new DOMRect(left, this.textContent?.startsWith('Offscreen') ? 1800 : 80, 500, 20);
    });
    update(1, 'First\n\nOffscreen old\n', true);
    expect(layer()).toBeNull();

    ed.commands.insertContentAt(1, 'My ');
    window.dispatchEvent(new Event('md-flush'));
    const edit = post.mock.lastCall?.[0];
    expect(edit?.type).toBe('edit');
    send({ type: 'editAccepted', revision: edit.revision });
    update(2, edit.markdown, true);
    expect(layer()).toBeNull();
    ed.commands.undo();
    ed.commands.redo();
    expect(layer()).toBeNull();

    update(3, 'Review result\n\nOffscreen old\n');
    expect(layer()).toBeNull();
    update(4, 'Review result\n\nOffscreen changed\n', true);
    const firstLayer = layer();
    const firstToast = message();
    expect(firstLayer?.children.length).toBe(1);
    expect(firstToast?.textContent).toBe('Updated from disk · 1 sectionShow');
    vi.advanceTimersByTime(700);

    update(5, 'Visible change\n\nReview result\n\nOffscreen changed\n', true);
    expect(layer()).not.toBe(firstLayer);
    expect(layer()?.children.length).toBe(2);
    expect(message()).toBe(firstToast);
    expect(message()?.textContent).toBe('Updated from disk · 2 sections');
    left = 91; // the change ruler appeared: the page moved sideways without resizing
    vi.advanceTimersToNextFrame();
    expect((layer()?.firstElementChild as HTMLElement).style.left).toBe('91px');
    vi.advanceTimersByTime(2480);
    expect(layer()).not.toBeNull();
    vi.advanceTimersByTime(20);
    expect(layer()).toBeNull();

    reduced = true;
    update(6, 'Visible change\n\nReview result\n\nOffscreen revised\n', true);
    const target = ed.view.dom.lastElementChild!;
    target.scrollIntoView = vi.fn();
    document.querySelector<HTMLButtonElement>('.md-external-show')?.click();
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'instant' });
    vi.advanceTimersByTime(2499);
    expect(layer()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(layer()).toBeNull();
  } finally {
    ed.destroy();
    page.remove();
    document.querySelector('.md-toast')?.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
