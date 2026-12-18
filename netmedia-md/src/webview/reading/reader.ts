// Reading Mode (a quieter view that stays editable), viewport checkpoints and the return point for temporary document jumps.
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { isReadingPosition } from '../../shared/readingPosition';
import type { ReadingPosition } from '../../protocol';
import { paragraphFocusEnabled, setViewportParagraph, setParagraphFocus } from '../blocks/paragraphFocus';
import { post } from '../bridge';
import { captureReadingPosition, firstViewportParagraph, observeVisibleParagraphs, revealReadingPosition } from './anchors';
import { matchesShortcut } from '../shortcuts';

const VISIBLE_TOP = 56;
const SAVE_DELAY = 220;

export function mountReader(editor: Editor, commitProperties: () => void) {
  const { view } = editor;
  const dom = view.dom;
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
    if (block) putCaretAt(block);
    dom.focus({ preventScroll: true });
    refreshParagraph();
    return true;
  };
  // Host snapshots apply absolute values; only a local toggle should take keyboard focus.
  const setMode = (enabled: boolean, interactive = false) => {
    if (reading === enabled) return;
    const position = ready && !document.hidden ? captureReadingPosition(view) : undefined;
    if (enabled && ready) {
      commitProperties();
      dom.dispatchEvent(new Event('md-end-diagram-edit'));
      window.dispatchEvent(new Event('md-flush'));
    }
    reading = enabled;
    document.body.classList.toggle('md-reading', reading);
    if (position) applyPosition(position);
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
      stopFollowing();
      setViewportParagraph(editor, null);
    }
    refreshParagraph();
  };

  dom.addEventListener('md-reading-jump', () => { if (ready) back ??= captureReadingPosition(view); }, { signal });
  window.addEventListener('scroll', () => {
    queueSave();
    refreshParagraph();
  }, { signal, passive: true });
  window.addEventListener('resize', refreshParagraph, { signal });
  editor.on('selectionUpdate', () => {
    if (editor.isFocused && paragraphFocusEnabled(editor)) {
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
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }, { signal });
  editor.on('destroy', () => {
    clearTimeout(timer);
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
