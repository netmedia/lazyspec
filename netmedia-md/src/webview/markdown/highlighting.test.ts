// Exercise idle syntax highlighting against real editor replacements, edits and undo.
import { Editor } from '@tiptap/core';
import type { Transaction } from '@tiptap/pm/state';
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

it('matches fresh highlighting after pending edits, structural changes and language changes', () => {
  const jobs = new Map<number, () => void>();
  let id = 0;
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => { jobs.set(++id, callback); return id; });
  vi.stubGlobal('cancelIdleCallback', (job: number) => jobs.delete(job));
  const settle = () => { for (const [job, callback] of jobs) { jobs.delete(job); callback(); } };
  const editor = new Editor({ element: document.createElement('div'), extensions: extensions(),
    content: parse('Intro\n\n```js\nconst count = 42\n```\n\n> ```css\n> body { color: red }\n> ```') });
  const doc = () => editor.state.doc;
  const fencePositions = () => {
    const positions: number[] = [];
    doc().descendants((node, pos) => { if (node.type.name === 'codeBlock') positions.push(pos); });
    return positions;
  };
  const check = () => {
    const fresh = new Editor({ element: document.createElement('div'), extensions: extensions(), content: editor.getJSON() });
    try {
      settle();
      expect(editor.view.dom.innerHTML).toBe(fresh.view.dom.innerHTML);
    } finally { fresh.destroy(); }
  };
  const apply = (change: (tr: Transaction) => Transaction) => {
    editor.view.dispatch(change(editor.state.tr));
    check();
  };
  try {
    editor.view.dispatch(editor.state.tr.insertText('pending', 3));
    apply(tr => tr.insertText('before', 2));
    apply(tr => tr.setNodeAttribute(fencePositions()[0], 'language', 'mermaid'));
    apply(tr => tr.setNodeAttribute(fencePositions()[0], 'language', 'ts'));
    apply(tr => tr.split(fencePositions()[0] + 8));
    apply(tr => tr.join(fencePositions()[1]));
    apply(tr => tr.insertText('green', fencePositions()[1] + 4).insertText('local', 2));
    apply(tr => tr.setNodeMarkup(fencePositions()[0], editor.schema.nodes.paragraph));
    apply(tr => tr.setNodeMarkup(doc().child(0).nodeSize, editor.schema.nodes.codeBlock, {language: 'js'}));
    apply(tr => tr.delete(fencePositions()[0], fencePositions()[1] + doc().nodeAt(fencePositions()[1])!.nodeSize));
  } finally { editor.destroy(); vi.unstubAllGlobals(); }
});
