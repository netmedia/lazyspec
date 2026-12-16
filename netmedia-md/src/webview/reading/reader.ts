// Reading Mode, viewport checkpoints and the return point for temporary document jumps.
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { isReadingPosition } from '../../shared/readingPosition';
import type { ReadingPosition } from '../../protocol';
import { paragraphFocusEnabled, setViewportParagraph, setParagraphFocus, viewportParagraph } from '../blocks/paragraphFocus';
import { post } from '../bridge';
import { captureReadingPosition, firstViewportParagraph, observeVisibleParagraphs, revealReadingPosition } from './anchors';
import { matchesShortcut } from '../shortcuts';

const VISIBLE_TOP = 56;
const SAVE_DELAY = 220;
const CLICK_DELAY = 500;
const INTERACTIVE = 'a, button, summary, input, select, textarea, label, audio[controls], video[controls], iframe, [tabindex], [contenteditable="false"], [role="button"], [role="link"], [role="checkbox"]';
const TASK_CHECKBOX = 'ul[data-type="taskList"] > li[data-checked] > label > input[type="checkbox"]';

export function mountReader(editor: Editor, commitProperties: () => void) {
  const { view } = editor;
  const dom = view.dom;
  const editAttributes = editor.options.editorProps.attributes;
  const events = new AbortController();
  const { signal } = events;
  let reading = false;
  let hostReading: boolean | undefined;
  let clickTimer: ReturnType<typeof setTimeout> | undefined;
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
  const firstParagraph = () => firstViewportParagraph(dom, VISIBLE_TOP, window.innerHeight);
  const observe = (deferred = false) => observeVisibleParagraphs(dom, VISIBLE_TOP, () => {
    if (followViewport) refreshParagraph();
  }, deferred);
  let observer = paragraphFocusEnabled(editor) ? observe() : undefined;
  let resumeTimer: ReturnType<typeof setTimeout> | undefined;
  const stopFollowing = () => {
    followViewport = false;
    if (resumeTimer !== undefined) clearTimeout(resumeTimer);
    resumeTimer = undefined;
    observer?.disconnect();
    observer = undefined;
  };
  const refreshParagraph = () => {
    if (!paragraphFocusEnabled(editor) || document.hidden) return;
    followViewport = true;
    // Brief scrolls between edits need only a viewport lookup. Rebuild the index in
    // post-paint slices once the user stays in viewport-follow mode.
    if (!observer && resumeTimer === undefined && typeof IntersectionObserver !== 'undefined') {
      resumeTimer = setTimeout(() => {
        resumeTimer = undefined;
        if (followViewport) observer = observe(true);
      }, SAVE_DELAY);
    }
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      if (!followViewport || !paragraphFocusEnabled(editor) || document.hidden) return;
      const observed = observer?.first();
      setViewportParagraph(editor, observed === undefined ? firstParagraph() : observed);
      // A font, image or collapsed section can shift the viewport during registration.
      if (observed === undefined && (resumeTimer !== undefined || observer)) refreshParagraph();
    });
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
      stopFollowing();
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
  const setMode = (enabled: boolean, interactive = false, keepViewport = false) => {
    if (reading === enabled) return;
    clearTimeout(clickTimer);
    const position = !keepViewport && ready && !document.hidden ? captureReadingPosition(view) : undefined;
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
    const block = position && applyPosition(position);
    if (!reading && interactive) {
      const target = paragraph instanceof HTMLElement && visible(paragraph) ? paragraph : firstParagraph() ?? block;
      if (target) putCaretAt(target);
    }
    if (interactive) dom.focus({ preventScroll: true });
    refreshParagraph();
  };
  const cancelClick = () => clearTimeout(clickTimer);
  dom.addEventListener('pointerdown', cancelClick, { capture: true, signal });
  dom.addEventListener('dblclick', cancelClick, { capture: true, signal });
  dom.addEventListener('click', event => {
    clearTimeout(clickTimer);
    if (!reading || event.defaultPrevented || event.button !== 0 || event.detail > 1
      || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const target = event.target;
    if (!(target instanceof Element) || target.closest('dialog, [role="dialog"], .md-change-history')) return;
    if (target.matches(TASK_CHECKBOX)) {
      // Native click (including Space) is followed by the task item's change handler.
      setMode(false, false, true);
      return;
    }
    const selection = document.getSelection();
    const link = target.closest('a');
    if (link && !target.closest('[contenteditable="false"]:not(.ProseMirror)')) {
      // Chromium can retain a previous text selection when a link is clicked.
      // Keep selection gestures over the link, and let the existing link handler open it otherwise.
      if (!view.state.selection.empty && (!selection?.rangeCount || !selection.getRangeAt(0).intersectsNode(link))) {
        const at = view.state.doc.resolve(view.posAtDOM(link, 0));
        view.dispatch(view.state.tr.setSelection(TextSelection.near(at)));
      }
      return;
    }
    const control = target.closest(INTERACTIVE);
    if (!event.detail || target === dom || (control && control !== dom) || selection?.isCollapsed === false) return;
    const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
    const doc = view.state.doc;
    if (!hit || !doc.resolve(hit.pos).parent.inlineContent) return;
    // Let a second click or a native text selection cancel the edit gesture.
    clickTimer = setTimeout(() => {
      if (doc !== view.state.doc || !dom.contains(target) || document.getSelection()?.isCollapsed === false
        || document.querySelector('dialog[open]')) return;
      setMode(false, false, true);
      dom.focus({ preventScroll: true });
      view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, hit.pos)));
    }, CLICK_DELAY);
  }, { capture: true, signal });
  const toggleMode = () => {
    setMode(!reading, true);
    post({ type: 'setReadingMode', enabled: reading });
  };
  const setParagraph = (enabled: boolean) => {
    if (paragraphFocusEnabled(editor) === enabled) return;
    setParagraphFocus(editor, enabled);
    if (enabled) observer = observe();
    else {
      stopFollowing();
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
      stopFollowing();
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
    if (matchesShortcut(event, 'readingMode')) toggleMode();
    else if (matchesShortcut(event, 'readingPosition')) {
      if (!backToPosition()) return;
    } else if (reading && paragraphFocusEnabled(editor) && event.target === dom
      && !event.altKey && !event.metaKey && !event.ctrlKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      moveParagraph(event.key === 'ArrowDown' ? 1 : -1);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }, { signal });
  editor.on('destroy', () => {
    clearTimeout(timer);
    clearTimeout(clickTimer);
    if (frame !== undefined) cancelAnimationFrame(frame);
    stopFollowing();
    events.abort();
  });

  return {
    load(position: unknown) {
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
      if (hostReading !== readingMode) {
        hostReading = readingMode;
        setMode(readingMode);
      }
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
