// The croat editor extension: live proofreading while typing plus the ONE renderer for every finding (store.ts). Live:
// ~800 ms after the last change the blocks without a cached result (units.ts) go to the host in serialized batches
// (queue.ts); findings show as subtle wavy underlines. The finding at the caret, or under the pointer, opens inline: the
// original struck through, the replacement after it, ✓ Accept and ✕ Dismiss (inline.ts). An explicit proofread (croat.ts)
// shows all of its suggestions that way, with the review bar (review.ts). Keys: ⌥↵ accepts and ⌥⌫ dismisses the finding at
// the caret, F8 / ⇧F8 go to the next / previous one; handled keys stop in the webview. Live runs only while croat is
// available and `mdEditor.croat.live` is on. Display only: never in the document or the file.
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import { proofreadLive } from './transport';
import { toast } from '../toast';
import { findingOf, kindClass, unitFindings } from './findings';
import { widgetFor } from './inline';
import { LiveQueue } from './queue';
import { mountReviewBar } from './review';
import type { ReviewBar } from './review';
import {
  accept, acceptAll, allFindings, applyState, clearAll, croatKey, dismiss, endReview, findingAt, go, hovered, ignored,
  initState, inlineActions, setMeta, stateOf,
} from './store';
import type { CroatState } from './store';
import { proofUnits } from './units';

export const OPEN_DELAY = 300;
export const CLOSE_DELAY = 250;

let enabled = false;
let live: { view: EditorView; queue: LiveQueue } | undefined;

const idle = (fn: () => void) => {
  if (typeof requestIdleCallback === 'function') requestIdleCallback(fn, { timeout: 1000 });
  else setTimeout(fn, 30);
};

/** Document range on screen (undefined when layout is unavailable). */
function visible(view: EditorView): { from: number; to: number } | undefined {
  try {
    const r = view.dom.getBoundingClientRect();
    const left = r.left + Math.min(24, r.width / 2);
    const top = view.posAtCoords({ left, top: Math.max(r.top, 0) + 2 });
    const bottom = view.posAtCoords({ left, top: Math.min(r.bottom, window.innerHeight) - 2 });
    return top && bottom ? { from: top.pos, to: bottom.pos } : undefined;
  } catch {
    return undefined;
  }
}

const overlaps = (a: Decoration, b: Decoration) => a.from < b.to && b.from < a.to;

/** Live findings from the cache for blocks with a result (blocks still waiting keep theirs); a review's stay on top. */
function render(view: EditorView, queue: LiveQueue) {
  const { doc } = view.state;
  const old = stateOf(view.state).set;
  const review = old.find(undefined, undefined, (sp) => !!sp.croat?.review);
  const reviewSet = DecorationSet.create(doc, [...review]); // create consumes its array
  const decos: Decoration[] = [...review];
  for (const u of proofUnits(doc)) {
    const r = queue.cache.get(u.hash);
    const found = r ? unitFindings(doc, u, r, ignored) : old.find(u.pos, u.pos + u.node.nodeSize, (sp) => !sp.croat?.review);
    decos.push(...found.filter((d) => !reviewSet.find(d.from, d.to).some((x) => overlaps(x, d))));
  }
  setMeta(view, { set: DecorationSet.create(doc, decos) });
}

/** Host status: live mode runs only when croat is available and `mdEditor.croat.live` is on. Off keeps a review's findings. */
export function setLive(on: boolean) {
  if (on === enabled) return;
  enabled = on;
  if (!live) return;
  if (on) return live.queue.resume();
  live.queue.stop();
  const { view } = live;
  setMeta(view, { drop: (f) => !f.review });
}

/** croat became unavailable: stop live mode and clear everything shown. */
export function resetCroat() {
  setLive(false);
  if (live) clearAll(live.view);
}

/** "Next Croatian Suggestion" (F8 in VS Code): the caret to the first finding after it (wrapping), opened inline. */
export function nextFinding(editor: Editor) {
  if (go(editor.view, allFindings(editor.state), 1)) return;
  toast(enabled ? 'No Croatian suggestions' : 'Live Croatian proofreading is off');
}

// ── display ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Findings, a review's inline widgets and the checking tint; memoized per state so typing does not rebuild widgets. */
const shown = new WeakMap<CroatState, DecorationSet>();
function display(state: EditorState): DecorationSet {
  const s = stateOf(state);
  let out = shown.get(s);
  if (!out) {
    const review = s.set.find(undefined, undefined, (sp) => !!sp.croat?.review);
    out = s.set.add(state.doc, [...review.map((d) => widgetFor(d, inlineActions)), ...s.checking.find()]);
    shown.set(s, out);
  }
  return out;
}

/** The finding at the caret (else under the pointer): marked current; a live one also opens inline. */
function current(state: EditorState): DecorationSet | null {
  const d = findingAt(state) ?? hovered(state);
  const f = d && findingOf(d);
  if (!d || !f) return null;
  const strike = !f.review && f.replacement !== undefined && !f.insert ? ' md-croat-sug' : '';
  const decos = [Decoration.inline(d.from, d.to, { class: `md-croat-current md-croat-${kindClass(f.kind)}${strike}` })];
  if (!f.review) decos.push(widgetFor(d, inlineActions));
  return DecorationSet.create(state.doc, decos);
}

// ── keys ─────────────────────────────────────────────────────────────────────────────────────────────────────────

function keydown(view: EditorView, e: KeyboardEvent): boolean {
  if (e.isComposing || e.metaKey || e.ctrlKey) return false;
  let done = false;
  if (e.key === 'F8' && !e.altKey) done = go(view, allFindings(view.state), e.shiftKey ? -1 : 1); // none: VS Code's F8 says so
  else if (e.altKey && !e.shiftKey && (e.key === 'Enter' || e.key === 'Backspace')) {
    const d = findingAt(view.state);
    if (d) { if (e.key === 'Enter') accept(view, d); else dismiss(view, [d]); done = true; }
  }
  if (done) { e.preventDefault(); e.stopPropagation(); } // VS Code's workbench must not see it as well
  return done;
}

// ── pointer ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Hovering a live underline (~300 ms) opens it inline; leaving it and its widget closes it again. */
function trackHover(view: EditorView): () => void {
  let onT: ReturnType<typeof setTimeout> | undefined, offT: ReturnType<typeof setTimeout> | undefined;
  const over = (e: MouseEvent) => {
    const t = e.target as Element | null;
    if (t?.closest?.('.md-croat-w')) return clearTimeout(offT);
    const m = t?.closest?.('.md-croat-mark');
    if (!m) return;
    clearTimeout(offT);
    let pos: number;
    try { pos = view.posAtDOM(m, 0); } catch { return; }
    const d = stateOf(view.state).set.find(pos, pos + 1, (sp) => !!sp.croat).find((x) => x.from <= pos && pos < x.to);
    const f = d && findingOf(d);
    const h = stateOf(view.state).hover;
    if (!d || !f || f.review || (h && h.id === f.id && h.from === d.from)) return;
    clearTimeout(onT);
    onT = setTimeout(() => setMeta(view, { hover: { id: f.id, from: d.from } }), OPEN_DELAY);
  };
  const out = (e: MouseEvent) => {
    if (!(e.target as Element | null)?.closest?.('.md-croat-mark, .md-croat-w')) return;
    clearTimeout(onT);
    clearTimeout(offT);
    offT = setTimeout(() => { if (stateOf(view.state).hover) setMeta(view, { hover: null }); }, CLOSE_DELAY);
  };
  view.dom.addEventListener('mouseover', over);
  view.dom.addEventListener('mouseout', out);
  return () => { clearTimeout(onT); clearTimeout(offT); view.dom.removeEventListener('mouseover', over); view.dom.removeEventListener('mouseout', out); };
}

function renderBar(bar: ReviewBar, state: EditorState) {
  const review = allFindings(state, true);
  bar.render(review.length, review.filter((d) => findingOf(d)?.replacement !== undefined).length, !!stateOf(state).run);
}

export const CroatLive = Extension.create({
  name: 'croatLive',
  priority: 1000, // ⌥↵ / ⌥⌫ on a finding come before the editor's own keymaps
  addProseMirrorPlugins() {
    return [
      new Plugin<CroatState>({
        key: croatKey,
        state: { init: initState, apply: applyState },
        props: { decorations: display, handleKeyDown: keydown },
        view(view) {
          const queue = new LiveQueue({
            units: () => proofUnits(view.state.doc),
            visible: () => visible(view),
            send: proofreadLive,
            render: () => render(view, queue),
            idle,
          });
          const bar = mountReviewBar({
            acceptAll: () => acceptAll(view),
            dismissAll: () => dismiss(view, allFindings(view.state, true)),
            step: (dir) => { go(view, allFindings(view.state, true), dir); },
            end: () => endReview(view, enabled),
          }, () => view.focus());
          const untrack = trackHover(view);
          live = { view, queue };
          if (enabled) queue.resume(); else queue.stop();
          return {
            update: (v, prev) => {
              const now = stateOf(v.state), was = stateOf(prev);
              if (now.set !== was.set || now.run !== was.run) renderBar(bar, v.state); // findings changed, or a check started/ended
              if (enabled && !v.state.doc.eq(prev.doc)) queue.touch();
            },
            destroy: () => { queue.stop(); untrack(); bar.destroy(); if (live?.view === view) live = undefined; },
          };
        },
      }),
      new Plugin({ key: new PluginKey('croatCurrent'), props: { decorations: current } }),
    ];
  },
});
