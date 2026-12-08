// Croat findings as ProseMirror inline DECORATIONS: display only, never in the document or the file. One model for both
// paths: live mode builds them per block from its cached result (unitFindings), an explicit proofread from its range's
// result (rangeFindings, flagged `review`). They map through every transaction, drop when their text changed, and apply
// only while their text is still exactly what croat saw: one finding (applyFinding) or many in one step (applyFindings).
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { CroatResult } from '../../protocol';
import type { TextMap } from './textMap';
import type { ProofUnit } from './units';

export interface Finding {
  /** Unique within its source: croat's edit id (prefixed `r<run>:` in a review), else the context key. */
  id: string;
  /** The finding by its document context (text, change and ~12 characters around it): the same in live mode and in a review,
   *  so a dismissal carries over from one to the other. */
  key: string;
  kind: string;
  original: string;
  /** Absent for a variant croat only reports (nothing to apply). */
  replacement?: string;
  suggestion?: string;
  /** The decorated document text: the finding is valid only while it is unchanged. */
  text: string;
  /** An insertion (empty `original`) decorates a neighbouring character and inserts at its end or start. */
  insert?: 'end' | 'start';
  /** From an explicit proofread: shown in full (struck original + replacement) until the review ends. */
  review?: boolean;
}

/** Non-standard forms share one colour, everything else (spelling, grammar, punctuation) the other. */
const VARIANTS = new Set(['serbian', 'bosnian', 'montenegrin', 'ekavian', 'cyrillic']);
export const kindClass = (kind: string) => (VARIANTS.has(kind) ? 'variant' : 'fix');

const KIND_LABEL: Record<string, string> = {
  serbian: 'Serbian form', bosnian: 'Bosnian form', montenegrin: 'Montenegrin form', ekavian: 'ekavian form', cyrillic: 'Cyrillic',
  correction: 'correction', construction: 'construction', preposition: 'preposition',
};
export const kindLabel = (kind: string) => KIND_LABEL[kind] ?? kind;

/** A visible form of a possibly empty or whitespace-only string. */
export const show = (s: string) => (s === '' ? '∅' : s.trim() === '' ? s.replace(/ /g, '␣') : s);

/** "original → replacement" as a reader sees it (insertions with their neighbour), for labels. */
export function describe(f: Finding): string {
  const to = f.replacement ?? f.suggestion;
  if (f.insert && f.replacement !== undefined) return f.insert === 'end' ? `${f.text} → ${f.text}${f.replacement}` : `${f.text} → ${f.replacement}${f.text}`;
  return to !== undefined ? `${show(f.original)} → ${show(to)}` : show(f.original);
}

export const findingOf = (d: Decoration): Finding | undefined => (d.spec as { croat?: Finding }).croat;

/** Where the change goes: the replaced range, or the insertion point. */
export function changeRange(d: Decoration): [number, number] {
  const f = findingOf(d);
  return f?.insert === 'end' ? [d.to, d.to] : f?.insert === 'start' ? [d.from, d.from] : [d.from, d.to];
}

const CONTEXT = 12;
function contextKey(doc: PMNode, from: number, to: number, change: string): string {
  const $a = doc.resolve(from), $b = doc.resolve(to);
  const before = doc.textBetween(Math.max($a.start(), from - CONTEXT), from, undefined, '￼');
  const after = doc.textBetween(to, Math.min($b.end(), to + CONTEXT), undefined, '￼');
  return `${before}|${doc.textBetween(from, to)}→${change}|${after}`;
}

/** The decoration of a finding; its classes say how it renders (live: wavy underline, review: struck through). */
export function findingDeco(from: number, to: number, f: Finding): Decoration {
  const style = !f.review ? 'md-croat-mark' : f.insert ? 'md-croat-mark md-croat-anchor' : f.replacement !== undefined ? 'md-croat-mark md-croat-sug' : 'md-croat-mark md-croat-hint';
  return Decoration.inline(from, to, { class: `${style} md-croat-${kindClass(f.kind)}`, nodeName: 'span' }, { croat: f });
}

const ignoredBy = (ignored: ReadonlySet<string>, f: { id: string; key: string }) => ignored.has(f.id) || ignored.has(f.key);

/** Decorations from a croat result over text mapped by `map`, whose positions are relative to `base`. */
function resultFindings(doc: PMNode, map: TextMap, base: number, r: CroatResult, ignored: ReadonlySet<string>, prefix?: string): Decoration[] {
  const out: Decoration[] = [];
  const spans: [number, number][] = [];
  const review = prefix !== undefined;
  for (const e of r.edits) {
    spans.push([e.start, e.end]);
    const rel = map.resolve(e);
    if (!rel) continue;
    let from = base + rel.from, to = base + rel.to, insert: Finding['insert'];
    if (from === to) { // an insertion: decorate the character before it (or after, at the block start)
      const $p = doc.resolve(from);
      if ($p.parentOffset > 0) { from--; insert = 'end'; } else if ($p.parentOffset < $p.parent.content.size) { to++; insert = 'start'; } else continue;
    }
    const text = doc.textBetween(from, to);
    if (!text) continue;
    const key = contextKey(doc, from, to, `${insert ?? ''}${e.replacement}`);
    const id = `${prefix ?? ''}${e.id ?? key}`;
    if (ignoredBy(ignored, { id, key })) continue;
    out.push(findingDeco(from, to, { id, key, kind: e.kind, original: e.original, replacement: e.replacement, text, insert, review }));
  }
  for (const v of r.variants) {
    if (v.start === undefined || v.end === undefined || v.end <= v.start) continue;
    if (spans.some(([s, t]) => v.start! < Math.max(t, s + 1) && s < v.end!)) continue; // the edit already shows it
    const rel = map.resolve({ start: v.start, end: v.end, original: v.word, replacement: '', kind: v.kind });
    if (!rel) continue;
    const from = base + rel.from, to = base + rel.to;
    const key = contextKey(doc, from, to, `?${v.suggestion ?? ''}`);
    const id = `${prefix ?? ''}v|${key}`;
    if (ignoredBy(ignored, { id, key })) continue;
    out.push(findingDeco(from, to, { id, key, kind: v.kind, original: v.word, suggestion: v.suggestion, text: v.word, review }));
  }
  return out;
}

/** Live mode: decorations for one block from its croat result, skipping ignored findings and any that no longer resolve. */
export function unitFindings(doc: PMNode, u: ProofUnit, r: CroatResult, ignored: ReadonlySet<string>): Decoration[] {
  return resultFindings(doc, u.map, u.pos + 1, r, ignored);
}

/** An explicit proofread: review decorations for the result of `map` (built on `doc` with absolute positions). */
export function rangeFindings(doc: PMNode, map: TextMap, r: CroatResult, ignored: ReadonlySet<string>, run: number): Decoration[] {
  return resultFindings(doc, map, 0, r, ignored, `r${run}:`);
}

/** The same finding shown live-style (a review ended). */
export const asLive = (d: Decoration): Decoration => findingDeco(d.from, d.to, { ...findingOf(d)!, review: false });

/** Changed ranges of `tr` in its final document. */
function touched(tr: Transaction): [number, number][] {
  const out: [number, number][] = [];
  tr.mapping.maps.forEach((map, i) => map.forEach((_a, _b, from, to) => {
    const rest = tr.mapping.slice(i + 1);
    out.push([rest.map(from, -1), rest.map(to, 1)]);
  }));
  return out;
}

const isStale = (doc: PMNode, d: Decoration) => d.from >= d.to || d.to > doc.content.size || doc.textBetween(d.from, d.to) !== findingOf(d)?.text;

/** Map the findings through `tr`; drop those whose text changed (only near the changed ranges is checked). */
export function mapFindings(set: DecorationSet, tr: Transaction): DecorationSet {
  if (!tr.docChanged || set === DecorationSet.empty) return set;
  const mapped = set.map(tr.mapping, tr.doc);
  const stale = touched(tr).flatMap(([a, b]) => mapped.find(a, b)).filter((d) => isStale(tr.doc, d));
  return stale.length ? mapped.remove(stale) : mapped;
}

/** Findings that are still exactly what croat saw in `doc` (after mapping a set from an older document). */
export const stillValid = (doc: PMNode, decos: Decoration[]) => decos.filter((d) => !isStale(doc, d));

/** The finding's change as one transaction, or null when its text changed since croat saw it (or there is nothing to apply). */
export function applyFinding(state: EditorState, d: Decoration): Transaction | null {
  return applyFindings(state, [d]);
}

/** One transaction applying the valid, non-overlapping findings, last first so earlier positions stay valid; null when none. */
export function applyFindings(state: EditorState, decos: Decoration[]): Transaction | null {
  const ok = decos
    .filter((d) => findingOf(d)?.replacement !== undefined && !isStale(state.doc, d))
    .map((d) => ({ d, r: changeRange(d) }))
    .sort((a, b) => b.r[0] - a.r[0] || b.r[1] - a.r[1]);
  const tr = state.tr;
  let floor = Infinity, n = 0;
  for (const { d, r: [a, b] } of ok) {
    if (b > floor) continue; // overlaps one already applied
    tr.insertText(findingOf(d)!.replacement!, a, b); // keeps the marks at the replaced text
    floor = a;
    n++;
  }
  return n ? tr : null;
}

/** Remove the findings matching `drop` from `set`. */
export const without = (set: DecorationSet, drop: (f: Finding) => boolean) => set.remove(set.find(undefined, undefined, (s) => !!s.croat && drop(s.croat as Finding)));
