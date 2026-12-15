// The durable draft follows each native editor update, including edits made before the host debounce fires.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import type { WebviewMessage } from '../protocol';
import { extensions } from './markdown/schema';
import { onEditorUpdate, startSync } from './sync';

const bridge = vi.hoisted(() => {
  const postMessage = vi.fn<(message: WebviewMessage) => void>();
  const setState = vi.fn<(state: {pendingMarkdown?: string}) => void>();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage, setState }));
  return { postMessage, setState };
});

it('checkpoints exact bytes before debounce, flushes once and preserves the latest draft through a host replacement', async () => {
  const page = document.createElement('div');
  const editor = new Editor({ element: page, extensions: extensions(), onUpdate: onEditorUpdate });
  const source = '---\r\ntitle: Test\r\n---\r\nA __word__.\r\n\r\n> Leave *this*.\r\n';
  const update = (markdown: string, version: number) => window.dispatchEvent(new MessageEvent('message', { data: {type: 'update', markdown, version} }));
  const append = (s: string) => editor.view.dispatch(editor.state.tr.insertText(s, editor.state.doc.firstChild!.nodeSize - 1));
  const edits = () => bridge.postMessage.mock.calls.map(([message]) => message).filter(m => m.type === 'edit');
  try {
    startSync(editor, page, () => {}, () => {});
    update(source, 1);
    await Promise.resolve();
    expect(bridge.setState).not.toHaveBeenCalled();
    append('1');
    await Promise.resolve();
    expect(bridge.setState).toHaveBeenLastCalledWith({pendingMarkdown: source.replace('__.', '__.1')});
    append('2');
    await Promise.resolve();
    const saved = source.replace('__.', '__.12');
    expect(bridge.setState).toHaveBeenLastCalledWith({pendingMarkdown: saved});
    expect(edits()).toHaveLength(0);
    window.dispatchEvent(new Event('md-flush'));
    window.dispatchEvent(new Event('md-flush'));
    expect(edits().map(m => m.markdown)).toEqual([saved]);
    append('3');
    update('External replacement.\n', 2);
    await Promise.resolve();
    expect(bridge.postMessage).toHaveBeenCalledWith(expect.objectContaining({type: 'recoverDraft', markdown: source.replace('__.', '__.123')}));
    expect(editor.state.doc.firstChild!.textContent).toBe('External replacement.');
  } finally { editor.destroy(); }
});
