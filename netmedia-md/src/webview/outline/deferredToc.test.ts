// Hydration and navigation through an authored TOC while its editable link views are pending.
import { Editor } from '@tiptap/core';
import { afterEach, expect, it, vi } from 'vitest';
import { composeBody, parse, sourceMap } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { ParagraphFocus } from '../blocks/paragraphFocus';
import { AutoToc } from './toc';

afterEach(() => vi.useRealTimers());
const doc = (title: string) => `# ${title}

<!-- netmedia.md:toc -->

- [Original](#old)
  - [Nested](#nested)

<!-- /netmedia.md:toc -->

*  Untouched   words
`;

function openEditor(markdown = doc('Title')) {
  vi.useFakeTimers();
  const onUpdate = vi.fn();
  const editor = new Editor({ extensions: [...extensions(), ParagraphFocus, AutoToc], content: '', onUpdate });
  editor.chain().setMeta('addToHistory', false).setContent(parse(markdown), { emitUpdate: false }).run();
  const links = () => [...editor.view.dom.querySelectorAll('nav a[href]')].map(a => [a.textContent, a.getAttribute('href')]);
  return { editor, onUpdate, links };
}

it('opens editable prose before TOC rows, preserves authored links and sends no hydration edit', () => {
  const { editor, onUpdate, links } = openEditor();
  try {
    const original = editor.state.doc;
    const source = sourceMap(doc('Title'), original);
    expect(editor.view.dom.querySelector('h1')?.textContent).toBe('Title');
    expect(editor.isEditable).toBe(true);
    expect(links()).toEqual([]);
    vi.runAllTimers();
    expect(links()).toEqual([['Original', '#old'], ['Nested', '#nested']]);
    expect(editor.state.doc).toBe(original);
    expect(composeBody(editor.state.doc, source).text).toBe(doc('Title'));
    expect(onUpdate).not.toHaveBeenCalled();
  } finally { editor.destroy(); }
});

it('materializes a selected pending row immediately and keeps an edit through completion', () => {
  const { editor, links } = openEditor();
  try {
    let pos = 0;
    editor.state.doc.descendants((node, at) => { if (node.isText && node.text === 'Original') pos = at; });
    editor.commands.setTextSelection(pos + 1);
    expect(links()).toEqual([['Original', '#old']]);
    editor.view.dispatch(editor.state.tr.insertText('x'));
    vi.runAllTimers();
    expect(links()).toEqual([['Oxriginal', '#old'], ['Nested', '#nested']]);
    expect(editor.state.selection.from).toBe(pos + 2);
    expect(editor.commands.undo()).toBe(true);
    expect(links()[0]).toEqual(['Original', '#old']);
  } finally { editor.destroy(); }
});

it('discards pending rows replaced by a newer host document', () => {
  const { editor, links, onUpdate } = openEditor();
  try {
    editor.commands.setContent(parse(doc('Next').replace('[Nested](#nested)', '[Later](#later)')), { emitUpdate: false });
    vi.runAllTimers();
    expect(links()).toEqual([['Original', '#old'], ['Later', '#later']]);
    expect(onUpdate).not.toHaveBeenCalled();
  } finally { editor.destroy(); }
});

it('retains the native text nodes and scopes deferred attributes to the managed list', () => {
  const title = '[Original](#old "Stored title")';
  const authored = doc('Title').replace('[Original](#old)', title) + '\n' + title;
  const { editor, onUpdate } = openEditor(authored);
  try {
    const nav = editor.view.dom.querySelector('nav')!;
    const deferred = nav.querySelector('a')!;
    const text = deferred.firstChild;
    const external = editor.view.dom.querySelector(':scope > p > a')!;
    expect(external.getAttribute('href')).toBe('#old');
    expect(deferred.hasAttribute('href')).toBe(false);
    deferred.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(deferred.outerHTML).toBe(external.outerHTML);
    vi.runAllTimers();
    expect(nav.querySelector('a')).toBe(deferred);
    expect(deferred.firstChild).toBe(text);
    expect(nav.querySelector('.md-toc-pending')).toBeNull();
    expect(onUpdate).not.toHaveBeenCalled();
  } finally { editor.destroy(); }
});
