// Exercise idle syntax highlighting against real editor replacements, edits and undo.
import { Editor } from '@tiptap/core';
import { expect, it, vi } from 'vitest';
import { extensions } from './schema';
import { parse } from './markdown';

it('colours the current fences without changing content, selection or history', () => {
  const jobs = new Map<number, () => void>();
  let id = 0;
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { jobs.set(++id, callback); return id; });
  vi.stubGlobal('cancelIdleCallback', (job: number) => jobs.delete(job));
  const settle = () => {
    for (const [job, callback] of jobs) { jobs.delete(job); callback(); }
  };
  const editor = new Editor({ element: document.createElement('div'), extensions: extensions() });
  const updates = vi.fn();
  editor.on('update', updates);
  const load = (body: string) => editor.chain().setMeta('addToHistory', false).setContent(parse(body), { emitUpdate: false }).run();
  try {
    load('```js\nconst old = true\n```');
    load('Intro\n\n```ts\nlet value = 42\n```\n\n```mermaid\nflowchart TD\nA-->B\n```');
    const before = editor.state.doc;
    const selection = editor.state.selection;
    expect(editor.view.dom.querySelector('.hljs-keyword')).toBeNull();
    settle();
    expect(editor.view.dom.querySelector('.hljs-keyword')?.textContent).toBe('let');
    expect(editor.view.dom.querySelector('code.language-mermaid span[class^=hljs]')).toBeNull();
    expect(editor.state.doc).toBe(before);
    expect(editor.state.selection.eq(selection)).toBe(true);
    expect(editor.can().undo()).toBe(false);
    expect(updates).not.toHaveBeenCalled();

    const code = before.child(1);
    const start = before.firstChild!.nodeSize + 1;
    editor.view.dispatch(editor.state.tr.insertText('// comment', start, start + code.content.size));
    settle();
    expect(editor.view.dom.querySelector('.hljs-keyword')).toBeNull();
    expect(editor.view.dom.querySelector('.hljs-comment')?.textContent).toBe('// comment');
    editor.commands.undo();
    settle();
    expect(editor.state.doc.eq(before)).toBe(true);
    expect(editor.view.dom.querySelector('.hljs-keyword')?.textContent).toBe('let');
    expect(editor.can().undo()).toBe(false);
    load('```ts\nconst pending = 0\n```');
  } finally { editor.destroy(); vi.unstubAllGlobals(); }
  expect(jobs.size).toBe(0);
});
