// The Word View handles platform shortcuts and asks the host to copy a read-only source reference.
import { afterEach, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { CellSelection } from '@tiptap/pm/tables';
import { extensions } from '../markdown/schema';
import { composeBody, parse, sourceMap } from '../markdown/markdown';
import { copyClaudeReference, onHostMessage } from '../bridge';
import { sourceProjection } from '../sync';
import { ghostSourceHash } from '../../shared/ghostSource';
import { mountClaudeReference } from './claudeReference';

vi.mock('../bridge', () => ({ copyClaudeReference: vi.fn(async () => ({ ok: true, message: 'Copied' })), onHostMessage: vi.fn() }));
vi.mock('../sync', () => ({ sourceProjection: vi.fn() }));
vi.mock('../toast', () => ({ toast: vi.fn() }));
let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  document.body.replaceChildren();
  document.getSelection()?.removeAllRanges();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

it.each(['MacIntel', 'Win32'])('handles the Claude shortcut once on %s and lets other chords through', async platform => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  const mac = platform === 'MacIntel';
  const source = 'First line\nSecond line\n';
  editor = new Editor({ element: document.createElement('div'), extensions: extensions(), content: parse(source) });
  const doc = editor.state.doc;
  const { text, starts } = composeBody(doc, sourceMap(source, doc));
  const flush = vi.fn();
  vi.mocked(sourceProjection).mockReturnValue({ source, body: text, starts, prefix: 0, crlf: false, flush });
  mountClaudeReference(editor);
  vi.mocked(onHostMessage).mock.calls.at(-1)![0]({ type: 'update', markdown: source, version: 1 });
  await Promise.resolve();
  editor.commands.setTextSelection({ from: 12, to: 18 });
  editor.isFocused = true;
  const forwarded = vi.fn();
  window.addEventListener('keydown', forwarded);
  try {
    const binding = mac ? { ctrlKey: true, metaKey: true } : { altKey: true };
    const event = new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ...binding, bubbles: true, cancelable: true });
    document.dispatchEvent(event);
    await Promise.resolve();
    expect(event.defaultPrevented).toBe(true);
    expect(forwarded).not.toHaveBeenCalled();
    expect(copyClaudeReference).toHaveBeenCalledWith(2, 2, ghostSourceHash(source));
    expect(flush).not.toHaveBeenCalled();
    document.dispatchEvent(new KeyboardEvent('keydown', {
      key: mac ? '˚' : 'k', code: 'KeyK', ...(mac ? { altKey: true } : { ctrlKey: true, metaKey: true }),
      bubbles: true, cancelable: true,
    }));
    const altGraph = new KeyboardEvent('keydown', { key: 'k', ...binding, bubbles: true, cancelable: true });
    vi.spyOn(altGraph, 'getModifierState').mockImplementation(name => name === 'AltGraph');
    document.dispatchEvent(altGraph);
    expect(forwarded).toHaveBeenCalledTimes(2);
    expect(copyClaudeReference).toHaveBeenCalledTimes(1);
  } finally { window.removeEventListener('keydown', forwarded); }
});


it('uses the live native selection across paragraphs even while the editor caret is stale', async () => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
  const source = '---\ntitle: Example\n---\n\nAlpha paragraph\n\nBravo paragraph\n\nCharlie paragraph\n';
  const body = source.slice(source.indexOf('Alpha'));
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({ element, extensions: extensions(), content: parse(body), editable: false });
  const { doc } = editor.state;
  const { text, starts } = composeBody(doc, sourceMap(body, doc));
  const flush = vi.fn();
  vi.mocked(sourceProjection).mockReturnValue({ source, body: text, starts, prefix: source.length - body.length, crlf: false, flush });
  mountClaudeReference(editor);
  const receive = vi.mocked(onHostMessage).mock.calls.at(-1)![0];
  receive({ type: 'update', markdown: source, version: 1 });
  await Promise.resolve();
  const paragraphs = editor.view.dom.querySelectorAll('p');
  const native = document.getSelection()!;
  native.setBaseAndExtent(paragraphs[0].firstChild!, 2, paragraphs[2].firstChild!, 4);
  expect(editor.state.selection.empty).toBe(true);
  receive({ type: 'copyClaudeReference' });
  expect(copyClaudeReference).toHaveBeenLastCalledWith(5, 9, ghostSourceHash(source));

  // The native selection can be backwards, and Reading Mode need not have
  // published a Tiptap focus event for a key dispatched from the document.
  native.setBaseAndExtent(paragraphs[2].firstChild!, 4, paragraphs[0].firstChild!, 2);
  const key = new KeyboardEvent('keydown', { code: 'KeyK', altKey: true, bubbles: true, cancelable: true });
  editor.view.dom.dispatchEvent(key);
  expect(key.defaultPrevented).toBe(true);
  expect(copyClaudeReference).toHaveBeenLastCalledWith(5, 9, ghostSourceHash(source));
  expect(copyClaudeReference).toHaveBeenCalledTimes(2);

  native.setBaseAndExtent(paragraphs[0].firstChild!, 2, paragraphs[2].firstChild!, 0);
  receive({ type: 'copyClaudeReference' });
  expect(copyClaudeReference).toHaveBeenLastCalledWith(5, 7, ghostSourceHash(source));

  native.selectAllChildren(document.body);
  receive({ type: 'copyClaudeReference' });
  expect(copyClaudeReference).toHaveBeenLastCalledWith(5, 9, ghostSourceHash(source));
  expect(flush).not.toHaveBeenCalled();
});


it('keeps a rectangular cell selection even when the browser exposes just the head cell', async () => {
  const source = '| Col A | Col B |\n| --- | --- |\n| Row A | Row B |\n';
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({ element, extensions: extensions(), content: parse(source) });
  const { doc } = editor.state;
  const { text, starts } = composeBody(doc, sourceMap(source, doc));
  vi.mocked(sourceProjection).mockReturnValue({ source, body: text, starts, prefix: 0, crlf: false, flush: vi.fn() });
  mountClaudeReference(editor);
  const receive = vi.mocked(onHostMessage).mock.calls.at(-1)![0];
  receive({ type: 'update', markdown: source, version: 1 });
  await Promise.resolve();
  const cells: number[] = [];
  doc.descendants((node, at) => {
    if (node.type.name === 'tableHeader' || node.type.name === 'tableCell') cells.push(at);
  });
  editor.view.dispatch(editor.state.tr.setSelection(CellSelection.create(doc, cells[0], cells[2])));
  const head = editor.view.dom.querySelector('td p')!.firstChild!;
  document.getSelection()!.setBaseAndExtent(head, 0, head, 3);
  receive({ type: 'copyClaudeReference' });
  expect(copyClaudeReference).toHaveBeenLastCalledWith(1, 3, ghostSourceHash(source));
});

it('leaves normal copy keys and the ProseMirror clipboard payload alone', () => {
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({ element, extensions: extensions(), content: parse('Copy **this** text') });
  mountClaudeReference(editor);
  editor.commands.setTextSelection({ from: 6, to: 10 });
  editor.isFocused = true;
  for (const modifiers of [{ metaKey: true }, { ctrlKey: true }]) {
    const key = new KeyboardEvent('keydown', { code: 'KeyC', key: 'c', ...modifiers, bubbles: true, cancelable: true });
    editor.view.dom.dispatchEvent(key);
    expect(key.defaultPrevented).toBe(false);
  }
  const data = new Map<string, string>();
  const event = new Event('copy', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: { clearData: () => data.clear(), setData: data.set.bind(data) } });
  editor.view.dom.dispatchEvent(event);
  expect(data.get('text/plain')).toBe('this');
  expect(data.get('text/html')).toContain('<strong');
  expect(copyClaudeReference).not.toHaveBeenCalled();
});
