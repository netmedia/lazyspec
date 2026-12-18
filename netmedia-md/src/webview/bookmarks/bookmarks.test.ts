// Exercise bookmark commands, persistence messages and markers through the editor and sync bridge.
import { Editor } from '@tiptap/core';
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { CellSelection } from '@tiptap/pm/tables';
import { expect, it, vi } from 'vitest';
import type { BookmarkAnchor, HostMessage, WebviewMessage } from '../../protocol';
import { publishStripMapping } from '../minimap/stripMapping';
import { extensions } from '../markdown/schema';
import { parse } from '../markdown/markdown';
import { sourceProjection, onEditorUpdate, startSync } from '../sync';
import { mountBookmarks, toggleBookmark } from './bookmarks';

const post = vi.hoisted(() => {
  const postMessage = vi.fn<(message: WebviewMessage) => void>();
  vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage }));
  return postMessage;
});

const send = (data: HostMessage) => window.dispatchEvent(new MessageEvent('message', { data }));
const latest = <T extends WebviewMessage['type']>(type: T) =>
  post.mock.calls.slice().reverse().map(([message]) => message).find((message): message is Extract<WebviewMessage, { type: T }> => message.type === type);

it.each([
  ['Plain paragraph', 'paragraph', 'Plain paragraph'],
  ['## Heading text', 'heading', 'Heading text'],
  ['- First item\n- Second item', 'listItem', 'First item'],
])('opens the note editor for the entire block at a caret in %s', (markdown, targetNode, exact) => {
  vi.useFakeTimers();
  const page = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: page, extensions: extensions(), content: parse(markdown) });
  const bookmarks = mountBookmarks(editor, () => {});
  try {
    send({ type: 'bookmarksState', revision: 0, anchors: [] });
    const caret = TextSelection.atStart(editor.state.doc).from + 2;
    editor.commands.setTextSelection(caret);
    expect(editor.state.selection.empty).toBe(true);
    send({ type: 'bookmarkCommand', action: 'comment' });
    vi.advanceTimersByTime(60);
    const form = page.querySelector('[aria-label="Add annotation"]')!;
    expect(form.querySelector('input[value=comment]:checked')).toBeTruthy();
    expect(latest('annotationPut')).toBeUndefined();
    form.querySelector<HTMLTextAreaElement>('textarea')!.value = 'A block comment.';
    form.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    expect(latest('annotationPut')?.anchor).toMatchObject({ type: 'comment', targetNode, quote: { exact } });
  } finally {
    bookmarks.dispose();
    editor.destroy();
    page.remove();
    post.mockClear();
    vi.useRealTimers();
  }
});

it('uses actual block, image and table selections for the quick bookmark command', () => {
  vi.useFakeTimers();
  const markdown = ['# Heading', 'Paragraph with ![image](asset.png)', '- List item',
    '```mermaid\ngraph TD\nA-->B\n```', '```ts\nconst value = 2\n```', '> [!NOTE] A callout',
    '| A | B |\n| --- | --- |\n| C | D |', 'End.'].join('\n\n');
  const page = document.body.appendChild(document.createElement('div'));
  const editor = new Editor({ element: page, extensions: extensions(), content: parse(markdown) });
  const bookmarks = mountBookmarks(editor, () => {});
  const anchors: BookmarkAnchor[] = [];
  const doc = editor.state.doc;
  const nodes = new Map<string, number[]>();
  doc.descendants((node, pos) => {
    const positions = nodes.get(node.type.name) ?? [];
    positions.push(pos);
    nodes.set(node.type.name, positions);
  });
  const position = (kind: string, index = 0) => nodes.get(kind)![index];
  let revision = 0;
  try {
    send({ type: 'bookmarkDocumentVersion', version: 1 });
    send({ type: 'bookmarksState', revision, anchors: [] });
    const firstCell = position('tableHeader'), lastCell = position('tableCell', 1);
    const cases = [
      ['heading', NodeSelection.create(doc, position('heading'))],
      ['paragraph', TextSelection.create(doc, position('paragraph') + 1)],
      ['image', NodeSelection.create(doc, position('image'))],
      ['listItem', NodeSelection.create(doc, position('listItem'))],
      ['diagram', NodeSelection.create(doc, position('codeBlock'))],
      ['code', TextSelection.create(doc, position('codeBlock', 1) + 1)],
      ['callout', NodeSelection.create(doc, position('blockquote'))],
      ['cell', CellSelection.create(doc, lastCell)],
      ['table', CellSelection.create(doc, firstCell, lastCell)],
    ] as const;
    for (const [kind, selection] of cases) {
      editor.view.dispatch(editor.state.tr.setSelection(selection));
      send({ type: 'bookmarkCommand', action: 'toggle' });
      vi.advanceTimersByTime(20);
      const anchor = latest('bookmarkPut')!.anchor;
      expect(anchor.element?.kind ?? anchor.targetNode).toBe(kind);
      anchors.push(anchor);
      send({ type: 'bookmarksState', revision: ++revision, anchors: [...anchors] });
    }
    send({ type: 'bookmarkCommand', action: 'toggle' });
    vi.advanceTimersByTime(20);
    expect(latest('bookmarkRemove')?.id).toBe(anchors.at(-1)!.id);

    send({ type: 'bookmarksState', revision: ++revision, anchors: [] });
    vi.advanceTimersByTime(20);
    expect(bookmarks.layout()).toEqual([]);
    expect(page.querySelector('.md-bookmark-gutter')).toBeNull();

    editor.commands.setTextSelection(1);
    const text = page.querySelector('h1')!.firstChild!;
    const range = document.createRange();
    range.setStart(text, 1);
    range.setEnd(text, 5);
    const native = window.getSelection()!;
    native.removeAllRanges();
    native.addRange(range);
    toggleBookmark(editor, position('heading') + 6);
    vi.advanceTimersByTime(20);
    expect(latest('bookmarkPut')?.anchor.quote?.exact).toBe('eadi');
    native.removeAllRanges();
    expect(editor.state.doc).toBe(doc);
  } finally {
    bookmarks.dispose();
    editor.destroy();
    page.remove();
    post.mockClear();
    vi.useRealTimers();
  }
});

it('keeps annotated Markdown byte-identical across editing, navigation, detachment and comment replies', () => {
  vi.useFakeTimers();
  const page = document.body.appendChild(document.createElement('div'));
  const ruler = document.body.appendChild(document.createElement('div'));
  ruler.className = 'md-change-ruler';
  ruler.innerHTML = '<div class="md-change-marker-track"></div>';
  const editor = new Editor({ element: page, extensions: extensions(), onUpdate: onEditorUpdate });
  const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ left: 100, right: 100, top: 100, bottom: 124 });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return new DOMRect(100, this.textContent === 'First' ? 100 : this.textContent === 'Last' ? 600 : 300, 450, 24);
  });
  const tick = () => vi.advanceTimersByTime(20);
  startSync(editor, page, () => {}, () => {});
  const bookmarks = mountBookmarks(editor, () => {});
  try {
    const source = '---\r\nkey:  value\r\n---\r\nFirst\r\n\r\n## Section\r\n\r\nLast\r\n';
    send({ type: 'update', version: 1, markdown: source });
    send({ type: 'bookmarksState', revision: 0, anchors: [] });
    const doc = editor.state.doc;
    const bubble = vi.fn();
    window.addEventListener('keydown', bubble);
    const key = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, altKey: true, ctrlKey: true, code: 'KeyK' });
    editor.view.dom.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(true);
    expect(bubble).not.toHaveBeenCalled();
    window.removeEventListener('keydown', bubble);
    tick();
    const first = latest('bookmarkPut')!.anchor;
    expect(first).toMatchObject({ index: 0, preview: 'First' });
    send({ type: 'bookmarksState', revision: 1, anchors: [first] });

    const lastPos = doc.child(0).nodeSize + doc.child(1).nodeSize + 1;
    toggleBookmark(editor, lastPos);
    tick();
    const last = { ...latest('bookmarkPut')!.anchor, type: 'todo' as const, name: 'fix pricing' };
    expect(last).toMatchObject({ index: 2, preview: 'Last' });
    send({ type: 'bookmarksState', revision: 2, anchors: [first, last] });
    tick();

    publishStripMapping(editor.view.dom, { projection: { scaleY: .1, pageHeight: 1000, dpr: 1 }, contentTop: 0 });
    expect(bookmarks.layout()).toMatchObject([{ kind: 'bookmark', top: 100 }, { kind: 'bookmark', top: 600 }]);
    expect(ruler.querySelectorAll('.md-bookmark-ruler-ticks span')).toHaveLength(2);
    send({ type: 'bookmarkCommand', action: 'list' });
    tick();
    expect(latest('bookmarkItems')?.items.map(({ path, preview }) => [path, preview])).toEqual([['', 'First'], ['Section', 'Last']]);
    send({ type: 'bookmarkCommand', action: 'previous' });
    tick();
    expect(scroll).toHaveBeenLastCalledWith({ top: 600 - window.innerHeight * .3, behavior: 'instant' });
    expect(document.querySelector('.md-toast.on')?.textContent).toBe('Todo: fix pricing');
    send({ type: 'bookmarkCommand', action: 'next' });
    tick();
    expect(scroll).toHaveBeenLastCalledWith({ top: 100 - window.innerHeight * .3, behavior: 'instant' });

    document.querySelector<HTMLButtonElement>('.md-bookmark-glyph')!.click();
    tick();
    document.querySelector<HTMLButtonElement>('.md-annotation-remove')!.click();
    tick();
    expect(latest('bookmarkRemove')).toEqual({ type: 'bookmarkRemove', id: first.id });
    send({ type: 'bookmarksState', revision: 3, anchors: [last] });
    tick();
    document.querySelector<HTMLButtonElement>('.md-toast.on button')!.click();
    tick();
    expect(latest('bookmarkPut')?.anchor).toEqual(first);
    expect(editor.state.doc).toBe(doc);
    expect(latest('edit')).toBeUndefined();
    expect(sourceProjection().source).toBe(source);

    send({ type: 'bookmarksState', revision: 4, anchors: [last, first] });
    send({ type: 'update', version: 2, markdown: 'Inserted\n\nFirst\n\n## Section\n\nLast\n', external: true });
    tick();
    const relocated = latest('bookmarkRelocate')!;
    expect(relocated).toMatchObject({ revision: 4, documentVersion: 2, anchors: [
      { id: last.id, index: 3 }, { id: first.id, index: 1 },
    ] });
    send({ type: 'bookmarksState', revision: 5, anchors: relocated.anchors });
    send({ type: 'update', version: 3, markdown: 'Inserted\n\nFirst\n\n## Section\n', external: true });
    tick();
    const detached = latest('bookmarkRelocate')!.anchors;
    expect(detached).toMatchObject([{ id: last.id, name: 'fix pricing', detached: true }, { id: first.id, index: 1 }]);
    send({ type: 'bookmarksState', revision: 6, anchors: detached });
    tick();

    // Capture the selection when the shortcut fires, even if the caret moves before the idle slice.
    editor.commands.setTextSelection({ from: 1, to: 5 });
    const add = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ctrlKey: true, shiftKey: true, altKey: true, code: 'KeyK' });
    editor.view.dom.dispatchEvent(add);
    editor.commands.setTextSelection(8);
    tick();
    expect(add.defaultPrevented).toBe(true);
    const form = () => document.querySelector<HTMLElement>('.md-annotation-popover')!;
    const name = () => form().querySelector<HTMLInputElement>('input[type=text]')!;
    const save = () => form().querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    name().value = 'Check margins';
    form().querySelector<HTMLInputElement>('input[value="comment"]')!.click();
    form().querySelector<HTMLTextAreaElement>('textarea')!.value = 'Needs another look.\nSee draft.';
    save();
    const comment = latest('annotationPut')!.anchor;
    expect(comment).toMatchObject({ name: 'Check margins', type: 'comment', quote: { exact: 'Inse' },
      note: 'Needs another look.\nSee draft.' });
    expect(latest('annotationPut')?.revision).toBe(6);
    send({ type: 'bookmarksState', revision: 7, anchors: [...detached, comment] });
    tick();
    send({ type: 'annotationEdit', action: 'edit', id: comment.id });
    tick();
    expect(name().value).toBe('Check margins');
    name().value = '  ';
    save();
    expect(latest('annotationPut')?.anchor.name).toBeUndefined();

    editor.commands.setTextSelection(1);
    send({ type: 'bookmarkCommand', action: 'list' });
    tick();
    expect(latest('bookmarkItems')?.items).toContainEqual(expect.objectContaining({
      id: last.id, name: 'fix pricing', path: expect.stringContaining('Detached'),
    }));
    send({ type: 'bookmarkJump', id: last.id });
    tick();
    const reattach = [...form().querySelectorAll('button')].find(button => /^re-attach here$/i.test(button.textContent ?? ''));
    expect(reattach).toBeDefined();
    reattach!.click();
    tick();
    expect(latest('annotationPut')?.anchor).toMatchObject({ id: last.id, type: 'todo', name: 'fix pricing', index: 0 });
    expect(latest('annotationPut')?.anchor.detached).toBeFalsy();

    send({ type: 'annotationEdit', action: 'edit', id: comment.id });
    tick();
    const reply = form().querySelector<HTMLTextAreaElement>('.md-annotation-thread textarea')!;
    reply.value = 'Checked against the spec.';
    reply.dispatchEvent(new Event('input'));
    form().querySelector<HTMLButtonElement>('.md-annotation-thread button')!.click();
    expect(latest('annotationReply')).toEqual({ type: 'annotationReply', id: comment.id, text: 'Checked against the spec.' });
    const resolved = { ...comment, status: 'resolved' as const, replies: [
      { author: 'A. Writer', date: '2026-02-01T10:00:00Z', text: 'Checked against the spec.' },
    ] };
    send({ type: 'bookmarksState', revision: 8, anchors: [...detached, resolved] });
    tick();
    expect(form().querySelector('.md-annotation-reply')?.textContent).toContain('Checked against the spec.');
    const putCount = post.mock.calls.filter(([m]) => m.type === 'annotationPut').length;
    name().value = 'Uncommitted draft';
    name().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(form()).toBeNull();
    expect(post.mock.calls.filter(([m]) => m.type === 'annotationPut')).toHaveLength(putCount);
    expect(bookmarks.layout().some(m => m.annotationType === 'comment')).toBe(false);
    expect(page.querySelector('.md-bookmark-glyph[data-resolved]')).not.toBeNull();
    send({ type: 'annotationShowResolved', show: true });
    expect(bookmarks.layout().some(m => m.annotationType === 'comment')).toBe(true);
    expect(sourceProjection().source).toBe('Inserted\n\nFirst\n\n## Section\n');
  } finally {
    bookmarks.dispose();
    editor.destroy();
    ruler.remove();
    page.remove();
    document.querySelector('.md-toast')?.remove();
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});
