// The croat plugin STATE and every action on it, shared by live mode and the explicit proofread: one DecorationSet of
// findings (live ones and a review's, see findings.ts), the range an explicit check is running on (with the step maps since
// it started, so its answer lands on the text as it is now), and the finding under the pointer. Display only: the
// document changes only through Accept (one transaction each, or one for Accept all); Dismiss is a session-only ignore.
import { PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Mapping } from '@tiptap/pm/transform';
import type { StepMap } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import { toast } from '../toast';
import { applyFinding, applyFindings, asLive, findingOf, mapFindings, without } from './findings';
import type { Finding } from './findings';

export interface CroatState {
  /** Findings, live and review. */
  set: DecorationSet;
  /** The range an explicit check is running on (the "checking" tint). */
  checking: DecorationSet;
  run?: { id: number; maps: readonly StepMap[] };
  /** The live finding under the pointer. */
  hover?: { id: string; from: number };
}

export interface Meta {
  set?: DecorationSet;
  drop?: (f: Finding) => boolean;
  start?: { id: number; from: number; to: number };
  finish?: number;
  /** End the "settled" fade of run `id` (set by finishCheck). */
  settled?: number;
  hover?: { id: string; from: number } | null;
}

export const croatKey = new PluginKey<CroatState>('croat');
const EMPTY: CroatState = { set: DecorationSet.empty, checking: DecorationSet.empty };

/** Findings hidden by Dismiss (ids and context keys), for this webview's session (one webview per document). */
export const ignored = new Set<string>();

export const stateOf = (state: EditorState): CroatState => croatKey.getState(state) ?? EMPTY;
export const setMeta = (view: EditorView, meta: Meta) => view.dispatch(view.state.tr.setMeta(croatKey, meta).setMeta('addToHistory', false));

export function initState(): CroatState { return EMPTY; }

export function applyState(tr: Transaction, s: CroatState): CroatState {
  const meta = tr.getMeta(croatKey) as Meta | undefined;
  if (!tr.docChanged && !meta) return s;
  let { set, checking, run, hover } = s;
  if (tr.docChanged) {
    set = mapFindings(set, tr);
    checking = checking.map(tr.mapping, tr.doc);
    if (run) run = { id: run.id, maps: run.maps.concat(tr.mapping.maps) };
    hover = undefined;
  }
  if (meta) {
    if (meta.finish !== undefined && run?.id === meta.finish) {
      // the checked range settles: a short fade from the pulse to still (styles/croat.css .md-croat-done), then nothing
      const r = checking.find()[0];
      run = undefined;
      checking = r && r.to > r.from ? DecorationSet.create(tr.doc, [Decoration.inline(r.from, r.to, { class: 'md-croat-done' }, { done: meta.finish })]) : DecorationSet.empty;
    }
    if (meta.settled !== undefined && !run && checking.find().some((d) => (d.spec as { done?: number }).done === meta.settled)) checking = DecorationSet.empty;
    if (meta.start) {
      const { id, from, to } = meta.start;
      run = { id, maps: [] };
      checking = to > from ? DecorationSet.create(tr.doc, [Decoration.inline(from, to, { class: 'md-croat-checking' }, { checking: id })]) : DecorationSet.empty;
    }
    if (meta.set) set = meta.set;
    if (meta.drop) set = without(set, meta.drop);
    if (meta.hover !== undefined) hover = meta.hover ?? undefined;
  }
  return { set, checking, run, hover };
}

const overlaps = (a: Decoration, b: Decoration) => a.from < b.to && b.from < a.to;

// ── finding lookup ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Every finding in document order (`review`: only a review's). */
export function allFindings(state: EditorState, review = false): Decoration[] {
  return stateOf(state).set.find(undefined, undefined, (sp) => !!sp.croat && (!review || sp.croat.review)).sort((a, b) => a.from - b.from);
}

/** The finding the caret is in (from ≤ caret < to); none with a range selected. */
export function findingAt(state: EditorState): Decoration | undefined {
  const { selection } = state;
  if (!selection.empty) return undefined;
  const pos = selection.from;
  return stateOf(state).set.find(pos, pos + 1, (sp) => !!sp.croat).find((d) => d.from <= pos && pos < d.to);
}

/** The finding with `id` nearest to `near`. */
export function locate(state: EditorState, id: string, near: number): Decoration | undefined {
  const hits = stateOf(state).set.find(undefined, undefined, (sp) => sp.croat?.id === id);
  return hits.sort((a, b) => Math.abs(a.from - near) - Math.abs(b.from - near))[0];
}

/** The live finding under the pointer, if it is still there. */
export function hovered(state: EditorState): Decoration | undefined {
  const h = stateOf(state).hover;
  return h ? stateOf(state).set.find(h.from, h.from + 1, (sp) => sp.croat?.id === h.id).find((d) => d.from === h.from) : undefined;
}

// ── actions ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Accept: one transaction (one undo step), only while the text is still what croat saw. */
export function accept(view: EditorView, d: Decoration) {
  if (findingOf(d)?.replacement === undefined) return toast('Nothing to apply here: croat only flags this form');
  const tr = applyFinding(view.state, d);
  if (!tr) return toast('The text changed. Nothing applied.', 3000);
  view.dispatch(tr.scrollIntoView());
}

/** Dismiss: hide this finding (here and wherever the same text and change appear) for the session. Writes nothing. */
export function dismiss(view: EditorView, decos: Decoration[]) {
  const fs = decos.map(findingOf).filter((f): f is Finding => !!f);
  if (!fs.length) return;
  const ids = new Set(fs.flatMap((f) => [f.id, f.key]));
  ids.forEach((i) => ignored.add(i));
  setMeta(view, { drop: (f) => ids.has(f.id) || ids.has(f.key) });
}

export const inlineActions = {
  accept: (view: EditorView, id: string, near: number) => { const d = locate(view.state, id, near); if (d) accept(view, d); },
  dismiss: (view: EditorView, id: string, near: number) => { const d = locate(view.state, id, near); if (d) dismiss(view, [d]); },
};

/** Accept all of the review: one transaction with the valid, non-overlapping suggestions. */
export function acceptAll(view: EditorView) {
  const tr = applyFindings(view.state, allFindings(view.state, true));
  if (!tr) return toast('The text changed. Nothing applied.', 3000);
  const n = tr.steps.length;
  view.dispatch(tr.scrollIntoView());
  toast(`${n} suggestion${n === 1 ? '' : 's'} accepted`);
}

/** End the review: its suggestions fall back to live-style display (`keep`), or are cleared. */
export function endReview(view: EditorView, keep: boolean) {
  const { set } = stateOf(view.state);
  const review = allFindings(view.state, true);
  if (!review.length) return;
  const rest = set.remove([...review]); // remove/create/add consume their array
  setMeta(view, { set: keep ? rest.add(view.state.doc, review.map(asLive)) : rest });
}

/** Caret to the previous / next finding in `list` (wrapping), scrolled into view. False when there is none. */
export function go(view: EditorView, list: Decoration[], dir: 1 | -1): boolean {
  if (!list.length) return false;
  const at = view.state.selection.from;
  const d = dir > 0 ? list.find((x) => x.from > at) ?? list[0] : [...list].reverse().find((x) => x.from < at) ?? list[list.length - 1];
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, d.from)).scrollIntoView());
  view.focus();
  return true;
}

// ── explicit check lifecycle ───────────────────────────────────────────────────────────────────────────────────────

let runs = 0;

/** Tint `from`–`to` as "checking" and start tracking edits made meanwhile; the run's id. */
export function beginCheck(view: EditorView, from: number, to: number): number {
  const id = ++runs;
  setMeta(view, { start: { id, from, to } });
  return id;
}

/** The edits made since run `id` began (undefined when a newer run replaced it). */
export function runMapping(state: EditorState, id: number): Mapping | undefined {
  const run = stateOf(state).run;
  return run?.id === id ? new Mapping([...run.maps]) : undefined;
}

export const SETTLE_MS = 900; // matches the md-croat-settle animation
/** After the settle fade, drop the "done" decoration (a newer run or a closed view makes this a no-op). */
const settleLater = (view: EditorView, id: number) => setTimeout(() => { if (!view.isDestroyed) setMeta(view, { settled: id }); }, SETTLE_MS);

/** End run `id`; with `review`, those suggestions replace the earlier review's in the checked range and the live findings under them. */
export function finishCheck(view: EditorView, id: number, review?: Decoration[]) {
  const s = stateOf(view.state);
  if (s.run?.id !== id) return;
  settleLater(view, id);
  if (!review) return setMeta(view, { finish: id });
  const range = s.checking.find()[0];
  let set = s.set;
  if (range) set = set.remove(set.find(range.from, range.to, (sp) => !!sp.croat?.review).filter((d) => overlaps(d, range)));
  set = set.remove(review.flatMap((r) => set.find(r.from, r.to).filter((d) => overlaps(d, r))));
  setMeta(view, { finish: id, set: set.add(view.state.doc, review) });
}

/** croat is gone: clear every finding and any running check. */
export function clearAll(view: EditorView) {
  const s = stateOf(view.state);
  if (s.set === DecorationSet.empty && !s.run) return;
  setMeta(view, { finish: s.run?.id, set: DecorationSet.empty });
}
