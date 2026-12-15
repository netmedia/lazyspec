// Reading Mode, viewport checkpoints and the return point for temporary document jumps.
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { isReadingPosition } from '../../shared/readingPosition';
import type { ReadingPosition } from '../../protocol';
import { paragraphFocusEnabled, setViewportParagraph, setParagraphFocus, viewportParagraph } from '../blocks/paragraphFocus';
import { post } from '../bridge';
import { captureReadingPosition, observeVisibleParagraphs, revealReadingPosition, visibleBlockIndex } from './anchors';

const VISIBLE_TOP = 56;
const SAVE_DELAY = 220;

export function mountReader(editor: Editor, commitProperties: () => void) {
  const { view } = editor;
  const dom = view.dom;
  const editAttributes = editor.options.editorProps.attributes;
  const events = new AbortController();
  const { signal } = events;
  let reading = false;
  let ready = false;
  let restore: ReadingPosition | undefined;
  let back: ReadingPosition | undefined;
  let saved: ReadingPosition | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame: number | undefined;
  let followViewport = false;
  let keyboardScroll: number | undefined; // Keep a keyboard-selected paragraph when its own scroll event arrives.

  const applyPosition = (position: ReadingPosition) => revealReadingPosition(view, position);
  const restoreWhenVisible = () => {
    if (!restore || document.hidden) return;
    applyPosition(restore);
    restore = undefined;
  };
  const save = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!ready || restore) return;
    const position = captureReadingPosition(view);
    if (!position || (saved?.block === position.block && saved.fingerprint === position.fingerprint && saved.offset === position.offset)) return;
    saved = position;
    post({ type: 'readingPosition', position });
  };
  const queueSave = () => {
    if (!ready || restore || document.hidden) return;
    timer ??= setTimeout(save, SAVE_DELAY);
  };
  const visible = (p: Element) => {
    const rect = p.getBoundingClientRect();
    return rect.height > 0 && rect.bottom > VISIBLE_TOP && rect.top < window.innerHeight;
  };
  const firstParagraph = () => {
    const blocks = dom.children;
    for (let i = visibleBlockIndex(blocks, VISIBLE_TOP); i >= 0 && i < blocks.length; i++) {
      const block = blocks[i];
      if (block.getBoundingClientRect().top >= window.innerHeight) break;
      if (block instanceof HTMLElement && block.matches('p') && visible(block)) return block;
      const nested = Array.from(block.querySelectorAll('p')).find(visible);
      if (nested) return nested;
    }
    return null;
  };
  const observe = () => observeVisibleParagraphs(dom, VISIBLE_TOP, () => {
    if (followViewport) refreshParagraph();
  });
  let observer = paragraphFocusEnabled(editor) ? observe() : undefined;
  const refreshParagraph = () => {
    if (!paragraphFocusEnabled(editor) || document.hidden) return;
    followViewport = true;
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      if (!followViewport || !paragraphFocusEnabled(editor) || document.hidden) return;
      setViewportParagraph(editor, observer ? observer.first() : firstParagraph());
    });
  };
  const syncChecklist = () => {
    dom.querySelectorAll<HTMLInputElement>('li[data-checked] > label > input[type="checkbox"]')
      .forEach((input) => { input.disabled = reading; });
  };
  const moveParagraph = (direction: -1 | 1) => {
    const current = viewportParagraph(editor);
    const paragraphs = Array.from(dom.querySelectorAll('p'));
    const visibleParagraph = current instanceof HTMLParagraphElement && visible(current) ? current : firstParagraph();
    const index = visibleParagraph ? paragraphs.indexOf(visibleParagraph as HTMLParagraphElement) : -1;
    const start = index >= 0 ? index + direction : direction === 1 ? 0 : paragraphs.length - 1;
    for (let i = start; i >= 0 && i < paragraphs.length; i += direction) {
      const next = paragraphs[i];
      const rect = next.getBoundingClientRect();
      if (!rect.height || (index < 0 && (direction === 1 ? rect.bottom <= VISIBLE_TOP : rect.top >= window.innerHeight))) continue;
      followViewport = false;
      if (rect.top < VISIBLE_TOP || rect.bottom > window.innerHeight) {
        window.scrollBy({ top: rect.top - VISIBLE_TOP, behavior: 'instant' });
      }
      keyboardScroll = window.scrollY;
      setViewportParagraph(editor, next);
      return;
    }
  };

  const putCaretAt = (block: Element) => {
    const start = view.state.doc.resolve(view.posAtDOM(block, 0));
    const caret = TextSelection.findFrom(start, 1, true) ?? TextSelection.findFrom(start, -1, true);
    if (caret) view.dispatch(view.state.tr.setSelection(caret));
  };
  const backToPosition = () => {
    if (!back) return false;
    const position = back;
    back = undefined;
    const block = applyPosition(position);
    if (!reading && block) putCaretAt(block);
    dom.focus({ preventScroll: true });
    refreshParagraph();
    return true;
  };
  // Host snapshots apply absolute values; only a local toggle should take keyboard focus.
  const setMode = (enabled: boolean, interactive = false) => {
    if (reading === enabled) return;
    const position = ready && !document.hidden ? captureReadingPosition(view) : undefined;
    const paragraph = reading ? viewportParagraph(editor) : null;
    if (enabled && ready) {
      commitProperties();
      dom.dispatchEvent(new Event('md-end-diagram-edit'));
      window.dispatchEvent(new Event('md-flush'));
    }
    reading = enabled;
    keyboardScroll = undefined;
    document.body.classList.toggle('md-reading', reading);
    editor.setOptions({
      editable: !reading,
      editorProps: { ...editor.options.editorProps, attributes: reading
        ? { role: 'document', 'aria-label': 'Document in Reading Mode', tabindex: '0' }
        : editAttributes },
    });
    syncChecklist();
    const block = position && applyPosition(position);
    if (!reading && interactive) {
      const target = paragraph instanceof HTMLElement && visible(paragraph) ? paragraph : firstParagraph() ?? block;
      if (target) putCaretAt(target);
    }
    if (interactive) dom.focus({ preventScroll: true });
    refreshParagraph();
  };
  const toggleMode = () => {
    setMode(!reading, true);
    post({ type: 'setReadingMode', enabled: reading });
  };
  const setParagraph = (enabled: boolean) => {
    if (paragraphFocusEnabled(editor) === enabled) return;
    setParagraphFocus(editor, enabled);
    if (enabled) observer = observe();
    else {
      observer?.disconnect();
      observer = undefined;
      followViewport = false;
      setViewportParagraph(editor, null);
    }
    refreshParagraph();
  };

  dom.addEventListener('md-reading-jump', () => { if (ready) back ??= captureReadingPosition(view); }, { signal });
  window.addEventListener('scroll', () => {
    queueSave();
    if (keyboardScroll === undefined || window.scrollY !== keyboardScroll) refreshParagraph();
    keyboardScroll = undefined;
  }, { signal, passive: true });
  window.addEventListener('resize', refreshParagraph, { signal });
  editor.on('selectionUpdate', () => {
    if (!reading && editor.isFocused && paragraphFocusEnabled(editor)) {
      followViewport = false;
      setViewportParagraph(editor, undefined);
    }
  });
  window.addEventListener('pagehide', () => { if (timer !== undefined) save(); }, { signal });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      if (timer !== undefined) save();
    } else {
      restoreWhenVisible();
      refreshParagraph();
    }
  }, { signal });
  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || event.shiftKey || (event.target instanceof Element && event.target.closest('dialog'))) return;
    if (event.altKey && (event.metaKey || event.ctrlKey)) {
      if (event.code === 'KeyR') toggleMode();
      else if (event.code !== 'KeyB' || !backToPosition()) return;
    } else if (reading && paragraphFocusEnabled(editor) && event.target === dom
      && !event.altKey && !event.metaKey && !event.ctrlKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      moveParagraph(event.key === 'ArrowDown' ? 1 : -1);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }, { signal });
  editor.on('destroy', () => {
    clearTimeout(timer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    observer?.disconnect();
    events.abort();
  });

  return {
    load(position: unknown) {
      if (reading) syncChecklist();
      if (ready) {
        refreshParagraph();
        return;
      }
      ready = true;
      restore = saved = isReadingPosition(position) ? position : undefined;
      restoreWhenVisible();
      refreshParagraph();
    },
    cancelRestore: () => { restore = undefined; },
    preservePosition(update: () => void) {
      const position = ready && reading && !document.hidden ? captureReadingPosition(view) : undefined;
      update();
      if (position) {
        applyPosition(position);
        refreshParagraph();
      }
    },
    isReading: () => reading,
    paragraphFocusEnabled: () => paragraphFocusEnabled(editor),
    canGoBack: () => !!back,
    backToPosition,
    applySettings(readingMode: boolean, paragraphFocus: boolean) {
      setMode(readingMode);
      setParagraph(paragraphFocus);
    },
    toggleMode,
    toggleParagraph() {
      const enabled = !paragraphFocusEnabled(editor);
      setParagraph(enabled);
      dom.focus({ preventScroll: true });
      post({ type: 'setParagraphFocus', enabled });
    },
  };
}

export type Reader = ReturnType<typeof mountReader>;
