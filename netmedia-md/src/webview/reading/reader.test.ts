// Reading preferences restore before the document projection, update live, and never serialize as edits.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { DEFAULT_SETTINGS } from '../../protocol';
import { post } from '../bridge';
import { ParagraphFocus } from '../blocks/paragraphFocus';
import { extensions } from '../markdown/schema';
import { applyPaneLayout, applySettings } from '../settings';
import { mountReader } from './reader';

vi.mock('../bridge', () => ({ post: vi.fn() }));

let editor: Editor | undefined;
afterEach(() => {
  editor?.destroy();
  document.body.className = '';
  document.body.removeAttribute('data-page-width');
  document.body.removeAttribute('data-outline');
  document.body.removeAttribute('style');
  vi.restoreAllMocks();
  vi.mocked(post).mockClear();
});

describe('reading view preferences', () => {
  it('applies saved values before load and does not echo host settings or steal focus', () => {
    const onUpdate = vi.fn();
    const commit = vi.fn();
    editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), ParagraphFocus], content: '<p>Paragraph.</p>', onUpdate });
    const reader = mountReader(editor, commit);
    const focus = vi.spyOn(editor.view.dom, 'focus');
    const settings = { ...DEFAULT_SETTINGS, pageWidth: 'wide' as const, readingMode: true, paragraphFocus: false };
    const before = editor.state.doc.toJSON();
    applySettings(settings, reader);
    expect(editor.isEditable).toBe(false);
    expect(reader.paragraphFocusEnabled()).toBe(false);
    expect(document.body.dataset.pageWidth).toBe('wide');
    expect(document.body.classList.contains('md-reading')).toBe(true);
    reader.load(undefined);
    applyPaneLayout(true);
    expect(document.body.dataset.pageWidth).toBe('wide');
    applyPaneLayout(false);
    expect(document.body.dataset.pageWidth).toBe('wide');
    applySettings({ ...settings, textSize: 20 }, reader);
    expect(reader.isReading()).toBe(true);
    expect(reader.paragraphFocusEnabled()).toBe(false);
    vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    applySettings(DEFAULT_SETTINGS, reader);
    expect(editor.isEditable).toBe(true);
    expect(reader.paragraphFocusEnabled()).toBe(true);
    expect(document.body.classList.contains('md-reading')).toBe(false);
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('sends explicit new values for local toggles and accepts their settings echo', () => {
    editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), ParagraphFocus], content: '<p>Paragraph.</p>' });
    const reader = mountReader(editor, vi.fn());
    reader.toggleMode();
    reader.toggleParagraph();
    expect(post).toHaveBeenCalledWith({ type: 'setReadingMode', enabled: true });
    expect(post).toHaveBeenCalledWith({ type: 'setParagraphFocus', enabled: false });
    applySettings({ ...DEFAULT_SETTINGS, readingMode: true, paragraphFocus: false }, reader);
    expect(reader.isReading()).toBe(true);
    expect(reader.paragraphFocusEnabled()).toBe(false);
    expect(post).toHaveBeenCalledTimes(2);
  });
});
