// Retain the browser's measured size of unchanged offscreen blocks while editing.
import type { Editor, EditorEvents } from '@tiptap/core';
import { ReplaceStep } from '@tiptap/pm/transform';

const activeClass = 'md-retain-block-layout';
// Natural layout keeps wheel scrolling cheaper on shorter documents. The measured
// typing p95 approached one 120 Hz frame at roughly 2,600 top-level blocks.
const minBlocks = 2_500;

/** The direct editor child containing a DOM mutation or native selection. */
function blockOf(root: HTMLElement, node: Node | null): Element | undefined {
  let block = node instanceof Element ? node : node?.parentElement;
  while (block && block.parentElement !== root) block = block.parentElement;
  return block ?? undefined;
}

function onScreen(block: Element | undefined): boolean {
  if (!block) return false;
  const box = block.getBoundingClientRect();
  return box.height > 0 && box.bottom > 0 && box.top < window.innerHeight;
}

export function mountBlockLayout(editor: Editor, page: HTMLElement): void {
  // Embedded callers do not receive VS Code's screen-reader state.
  if (document.body.classList.contains('md-embedded')) return;
  if (!globalThis.CSS?.supports('contain-intrinsic-block-size', 'auto none') || typeof ResizeObserver === 'undefined') return;
  let stop: (() => void) | undefined;
  const syncSize = () => {
    if (editor.state.doc.childCount >= minBlocks) stop ??= observeLayout(editor, page);
    else if (stop) { stop(); stop = undefined; }
  };
  syncSize();
  editor.on('transaction', syncSize);
  editor.on('destroy', () => { editor.off('transaction', syncSize); stop?.(); });
}

function observeLayout(editor: Editor, page: HTMLElement): () => void {
  const root = editor.view.dom;
  const events = new AbortController();
  const { signal } = events;
  let frame: number | undefined;
  let active = false;
  const editing = () => document.activeElement === root && root.isContentEditable && editor.state.selection.empty &&
    !document.hidden && !document.body.classList.contains('vscode-using-screen-reader');
  function enable() {
    frame = undefined;
    if (!editing() || root.currentCSSZoom !== 1 || document.fonts?.status === 'loading') return;
    page.classList.add(activeClass);
    active = true;
  }
  function reset() {
    if (active) page.classList.remove(activeClass);
    active = false;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    if (!editing()) return;
    // The native 'auto none' value remembers a natural layout during the intervening paint.
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(enable); });
  }

  root.addEventListener('focus', reset, { signal });
  root.addEventListener('blur', reset, { signal });
  window.addEventListener('resize', reset, { signal });
  window.addEventListener('md-settings', reset, { signal });
  document.addEventListener('visibilitychange', reset, { signal });
  for (const event of ['loading', 'loadingdone', 'loadingerror']) document.fonts?.addEventListener(event, reset, { signal });

  let width: number | undefined;
  const resize = new ResizeObserver(([entry]) => {
    if (entry.contentRect.width === width) return;
    width = entry.contentRect.width;
    reset();
  });
  resize.observe(root);

  const beforeTransaction = ({ transaction: tr, nextState }: EditorEvents['beforeTransaction']) => {
    if (!active) return;
    if (!nextState.selection.empty) { reset(); return; }
    if (!tr.docChanged) return;
    // The ordinary native edit already occupies its natural height. Unlock before an
    // external replacement or an offscreen command can calculate a scroll position.
    const caret = editor.state.selection.$head;
    const step = tr.steps.length === 1 ? tr.steps[0] : undefined;
    if (step instanceof ReplaceStep && !step.slice.openStart && !step.slice.openEnd &&
      (!step.slice.size || step.slice.content.firstChild?.isInline) && tr.doc === nextState.doc && caret.parent.isTextblock &&
      step.from >= caret.start() && step.to <= caret.end() && onScreen(blockOf(root, document.getSelection()?.anchorNode ?? null))) return;
    reset();
  };
  const selectionUpdate = () => { if (!active && frame === undefined && editing()) reset(); };
  editor.on('beforeTransaction', beforeTransaction);
  editor.on('selectionUpdate', selectionUpdate);

  // Decoration updates and view-only replacements do not always have document steps.
  const mutations = new MutationObserver(records => {
    if (!active && frame === undefined) return;
    const checked = new Set<Element>();
    for (const record of records) {
      if (record.target === root) {
        if (record.type === 'childList' || record.attributeName === 'contenteditable' || record.attributeName === 'style') { reset(); return; }
        continue;
      }
      const block = blockOf(root, record.target);
      if (!block || checked.has(block) || !block.matches('p, pre, .tableWrapper')) continue;
      if (!onScreen(block)) { reset(); return; }
      checked.add(block);
    }
  });
  mutations.observe(root, { subtree: true, childList: true, characterData: true, attributes: true });
  const appearance = new MutationObserver(records => {
    // The scope switch on the page itself must not invalidate its own result.
    if (records.some(r => r.target !== page || r.attributeName !== 'class' ||
      (r.oldValue ?? '').split(/\s+/).filter(c => c && c !== activeClass).join(' ') !==
      [...page.classList].filter(c => c !== activeClass).join(' '))) reset();
  });
  for (let el: HTMLElement | null = page; el; el = el.parentElement) {
    appearance.observe(el, { attributes: true, attributeFilter: ['class', 'style'], attributeOldValue: true });
  }

  reset(); // A paste or host update can cross the floor while the editor already has focus.
  return () => {
    editor.off('beforeTransaction', beforeTransaction);
    editor.off('selectionUpdate', selectionUpdate);
    if (frame !== undefined) cancelAnimationFrame(frame);
    events.abort();
    mutations.disconnect();
    appearance.disconnect();
    resize.disconnect();
    page.classList.remove(activeClass);
  };
}
