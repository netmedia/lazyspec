// Exercise block movement, editor marks, and Find through the live editor key handlers.
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { extensions } from '../markdown/schema';
import { turnIntoItems } from '../menus/turnInto';
import { copyItems } from '../pageActions';
import { BlockDrag } from './drag';
import { BlockHandle } from './handle';
import { DocumentFind } from './find';
import { BlockKeys } from './keys';

vi.hoisted(() => vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage: vi.fn() })));

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

describe.each(['MacIntel', 'Win32'])('editor shortcuts on %s', platform => {
  const mac = platform === 'MacIntel';
  const mod = mac ? { metaKey: true } : { ctrlKey: true };
  const wrongMod = mac ? { ctrlKey: true } : { metaKey: true };
  function mount(content: string): Editor {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    editor = new Editor({
      element: document.body.appendChild(document.createElement('div')),
      extensions: [...extensions(), BlockKeys, BlockHandle, DocumentFind],
      editorProps: { handleScrollToSelection: () => true },
      content,
    });
    return editor;
  }
  function press(editor: Editor, init: KeyboardEventInit): boolean {
    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
    editor.view.dom.dispatchEvent(event);
    return event.defaultPrevented;
  }

  it.each([
    ['strike', { key: 'S', keyCode: 83, code: 'KeyS', shiftKey: true }],
    ['code', { key: 'e', code: 'KeyE' }],
  ] as const)('passes %s through at a plain caret and toggles it on a selection or active mark', (mark, init) => {
    const editor = mount('<p>Text here</p>');
    expect(press(editor, { ...mod, ...init })).toBe(false);
    expect(editor.isActive(mark)).toBe(false);
    editor.commands.setTextSelection({ from: 1, to: 5 });
    expect(press(editor, { ...mod, ...init })).toBe(true);
    expect(editor.isActive(mark)).toBe(true);
    editor.commands.setTextSelection(3);
    expect(editor.isActive(mark)).toBe(true);
    expect(press(editor, { ...mod, ...init })).toBe(true);
    expect(editor.isActive(mark)).toBe(false);
  });

  it('lets rich-text copy reach the host without converting the block', () => {
    const editor = mount('<p>Text here</p>');
    expect(press(editor, { ...mod, altKey: true, key: mac ? 'ç' : 'c', keyCode: 67, code: 'KeyC' })).toBe(false);
    expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
    expect(turnIntoItems(editor).find(item => item.title === 'Code')?.hint).toBe('');
    expect(turnIntoItems(editor).find(item => item.title === 'Heading 1')?.hint).toBe(mac ? '⌥⌘1' : 'Ctrl+Alt+1');
    expect(copyItems(editor, () => editor.state.doc.content, undefined, () => {})
      .find(item => item.title === 'Copy as rich text')?.hint).toBe(mac ? '⌥⌘C' : 'Ctrl+Alt+C');
  });

  it('shows the duplicate and move shortcuts in the block menu', () => {
    const editor = mount('<p>First</p><p>Second</p>');
    vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue(new DOMRect(10, 10, 0, 20));
    expect(press(editor, { key: 'ContextMenu' })).toBe(true);
    const hints = Array.from(document.querySelectorAll('.md-block-menu .md-hint'), hint => hint.textContent);
    expect(hints).toEqual(expect.arrayContaining(mac ? ['⌘D', '⌥⇧⌘↑', '⌥⇧⌘↓'] : ['Ctrl+D', 'Shift+Alt+↑', 'Shift+Alt+↓']));
  });

  it('copies a dragged block only with the platform copy modifier', () => {
    const editor = mount('<p>First</p><p>Second</p>');
    const drag = new BlockDrag(editor.view);
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(200);
    vi.spyOn(editor.view.dom, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100));
    [...editor.view.dom.children].forEach((block, i) => {
      vi.spyOn(block, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, i * 40, 100, 40));
    });
    // jsdom provides MouseEvent but lacks a DragEvent and DataTransfer constructor.
    const transfer = { clearData: vi.fn(), setData: vi.fn(), setDragImage: vi.fn(), dropEffect: 'none' };
    const event = (type: string, copy: boolean) => {
      const dragEvent = new MouseEvent(type, {
        clientX: 50, clientY: 72, bubbles: true, cancelable: true, altKey: mac === copy, ctrlKey: mac !== copy,
      }) as DragEvent;
      Object.defineProperty(dragEvent, 'dataTransfer', { value: transfer });
      return dragEvent;
    };
    try {
      expect(drag.start(event('dragstart', true), { pos: 0, node: editor.state.doc.firstChild! })).toBe(true);
      document.dispatchEvent(event('dragover', false));
      expect(transfer.dropEffect).toBe('move');
      document.dispatchEvent(event('dragover', true));
      expect(transfer.dropEffect).toBe('copy');
      document.dispatchEvent(event('drop', true));
      expect(editor.state.doc.lastChild?.textContent).toBe('First');
      expect(editor.state.doc.firstChild?.textContent).toBe('First');
      expect(editor.state.doc.childCount).toBe(3);
    } finally { drag.destroy(); }
  });

  it('moves a block both ways with the platform shortcuts', () => {
    const editor = mount('<p>First</p><p>Second</p>');
    editor.commands.setTextSelection(9);
    const arrows = { key: 'ArrowUp', altKey: true, shiftKey: true };
    expect(press(editor, { ...arrows, ...(mac ? {} : { ctrlKey: true }) })).toBe(false);
    expect(editor.state.doc.firstChild?.textContent).toBe('First');
    expect(press(editor, { ...arrows, metaKey: mac })).toBe(true);
    expect(editor.state.doc.firstChild?.textContent).toBe('Second');
    expect(press(editor, { ...arrows, key: 'ArrowDown', metaKey: mac })).toBe(true);
    expect(editor.state.doc.firstChild?.textContent).toBe('First');
  });

  it('opens Find for the typed letter with the platform modifier', () => {
    const editor = mount('<p>Text here</p>');
    const panel = document.querySelector<HTMLElement>('.md-document-find');
    expect(panel?.hidden).toBe(true);
    expect(press(editor, { ...wrongMod, key: 'f', code: 'KeyF' })).toBe(false);
    expect(press(editor, { ...mod, key: 'x', code: 'KeyF' })).toBe(false);
    expect(panel?.hidden).toBe(true);
    expect(press(editor, { ...mod, key: 'f', code: 'KeyX' })).toBe(true);
    expect(panel?.hidden).toBe(false);
  });
});
