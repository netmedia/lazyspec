// Three-way Markdown merge. All ranges address the exact UTF-16 source, including its line terminators.
import { Lexer } from 'marked';
import { align } from '../webview/compare/align';

export interface Conflict { from: number; to: number; mine: string; external: string }
export interface MergeResult { text: string; conflicts: Conflict[] }
interface Change { from: number; to: number; text: string; mine: boolean }

const lines = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? [];

function blocks(text: string): string[] {
  // The editor's source map uses top-level marked raw tokens. Keep YAML outside the lexer too.
  const yaml = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[0] ?? '';
  const body = text.slice(yaml.length);
  const lf = body.replace(/\r\n/g, '\n');
  try {
    const tokens = new Lexer({ gfm: true }).blockTokens(lf).map(t => t.raw);
    if (tokens.join('') !== lf) return lines(text);
    if (body !== lf) {
      // Mixed endings cannot be reconstructed by applying one document-wide EOL.
      let at = 0;
      for (let i = 0; i < tokens.length; i++) {
        const start = at;
        for (let n = 0; n < tokens[i].length; n++, at++) if (body.startsWith('\r\n', at)) at++;
        tokens[i] = body.slice(start, at);
      }
    }
    return yaml ? [yaml, ...tokens] : tokens;
  } catch { return lines(text); }
}

function changes(base: string[], side: string[], mine: boolean): Change[] {
  const result: Change[] = [];
  let at = 0, removed = 0, added: string[] = [];
  function finish() {
    if (removed || added.length) {
      // Adjacent one-for-one line replacements can overlap on just one of the lines.
      if (removed === added.length) {
        for (let i = 0; i < removed; i++) result.push({ from: at + i, to: at + i + 1, text: added[i], mine });
      } else result.push({ from: at, to: at + removed, text: added.join(''), mine });
      at += removed;
      removed = 0;
      added = [];
    }
  }
  for (const pair of align(base, side)) {
    if (pair.kind === 'equal') { finish(); at++; continue; }
    if (pair.original !== undefined) removed++;
    if (pair.modified !== undefined) added.push(side[pair.modified]);
  }
  finish();
  return result;
}

function overlay(base: string[], from: number, to: number, edits: Change[]): string {
  let text = '', at = from;
  for (const edit of edits) {
    text += base.slice(at, edit.from).join('') + edit.text;
    at = edit.to;
  }
  return text + base.slice(at, to).join('');
}

function combine(base: string[], mine: string[], theirs: string[], refine: boolean): MergeResult {
  const edits = [...changes(base, mine, true), ...changes(base, theirs, false)]
    .sort((a, b) => a.from - b.from || a.to - b.to);
  const conflicts: Conflict[] = [];
  let text = '', at = 0;
  for (let i = 0; i < edits.length;) {
    const first = edits[i++];
    const group = [first];
    let end = first.to;
    // Touching half-open ranges compose. Two insertions at the same boundary compete.
    while (i < edits.length && (edits[i].from < end || (end === first.from && edits[i].to === end))) {
      end = Math.max(end, edits[i].to);
      group.push(edits[i++]);
    }
    text += base.slice(at, first.from).join('');
    at = end;
    if (group.length === 1) { text += first.text; continue; }
    const local = overlay(base, first.from, end, group.filter(e => e.mine));
    const external = overlay(base, first.from, end, group.filter(e => !e.mine));
    if (local === external) { text += local; continue; }
    if (refine && end > first.from && local && external) {
      const inner = combine(lines(base.slice(first.from, end).join('')), lines(local), lines(external), false);
      for (const h of inner.conflicts) conflicts.push({ ...h, from: text.length + h.from, to: text.length + h.to });
      text += inner.text;
    } else {
      conflicts.push({ from: text.length, to: text.length + external.length, mine: local, external });
      text += external;
    }
  }
  return { text: text + base.slice(at).join(''), conflicts };
}

export function merge3(base: string, mine: string, external: string): MergeResult {
  if (mine === external || base === external) return { text: mine, conflicts: [] };
  if (base === mine) return { text: external, conflicts: [] };
  // Most large documents have two localized edits. A complete unchanged line boundary
  // between the two replacements proves they compose without allocating a line index.
  if (base.length > 65536) {
    const [left, right] = [replacement(base, mine), replacement(base, external)].sort((a, b) => a.from - b.from);
    const newline = base.indexOf('\n', left.to);
    if (newline >= left.to && newline < right.from) {
      return { text: base.slice(0, left.from) + left.text + base.slice(left.to, right.from) + right.text + base.slice(right.to), conflicts: [] };
    }
  }
  // On large pages avoid running the Markdown lexer three times. Line alignment trims equal
  // prefixes/suffixes and bounds its LCS table. No Markdown parsing or diffing runs on scroll.
  const split = Math.max(base.length, mine.length, external.length) > 65536 ? lines : blocks;
  return combine(split(base), split(mine), split(external), split === blocks);
}

/** Keep adjacent unterminated EOF variants readable as separate lines. */
export function keepBoth(mine: string, external: string, eol: string): string {
  return mine + (mine && external && !mine.endsWith('\n') ? eol : '') + external;
}

type ContentChange = { rangeOffset: number; rangeLength: number; text: string };
function applyAlternatives(text: string, conflicts: Conflict[], start = 0, end = text.length) {
  let at = start, mine = '';
  for (const h of conflicts) { mine += text.slice(at, h.from) + h.mine; at = h.to; }
  return mine + text.slice(at, end);
}

/** Move a card through a native replacement. A change crossing cards keeps the entire old local
 * alternative, including intervening prose, as one choice against the entire changed region. */
function moveConflicts<T extends Conflict>(items: T[], previous: string, edits: readonly ContentChange[]) {
  let text = previous;
  for (const e of [...edits].sort((a, b) => b.rangeOffset - a.rangeOffset)) {
    const start = e.rangeOffset, end = start + e.rangeLength, delta = e.text.length - e.rangeLength;
    const before = items.filter(h => h.to <= start && h.from < start);
    const after = items.filter(h => h.from >= end);
    const touched = items.slice(before.length, items.length - after.length);
    let joined: T[] = [];
    if (touched.length) {
      const from = Math.min(start, touched[0].from), to = Math.max(end, touched[touched.length - 1].to);
      joined = [{ ...touched[0], from, to: to + delta, mine: applyAlternatives(text, touched, from, to),
        external: text.slice(from, start) + e.text + text.slice(end, to) }];
    }
    text = text.slice(0, start) + e.text + text.slice(end);
    items = [...before, ...joined, ...after.map(h => ({ ...h, from: h.from + delta, to: h.to + delta }))];
  }
  return items;
}

/** Host-owned conflict anchors. Keep the prior source only while a card needs rebasing. */
export class MergeConflicts {
  private sequence = 0;
  private source = '';
  items: (Conflict & { id: number })[] = [];

  replace(conflicts: Conflict[], source: string) {
    this.items = conflicts.map(h => ({ ...h, id: ++this.sequence }));
    this.source = conflicts.length ? source : '';
  }
  remove(id: number) {
    this.items = this.items.filter(h => h.id !== id);
    if (!this.items.length) this.source = '';
  }
  move(edits: readonly ContentChange[], current: string) {
    this.items = moveConflicts(this.items, this.source, edits);
    this.source = this.items.length ? current : '';
  }
  saved(): MergeResult | undefined {
    return this.items.length ? { text: this.source, conflicts: this.items } : undefined;
  }
  restore(saved: MergeResult | undefined, text: string) {
    if (!saved || typeof saved.text !== 'string' || !Array.isArray(saved.conflicts) || !saved.conflicts.length) return;
    const valid = saved.conflicts.every((h, i) => h && Number.isSafeInteger(h.from) && Number.isSafeInteger(h.to) &&
      h.from >= (i ? saved.conflicts[i - 1].to : 0) && h.from <= h.to && h.to <= saved.text.length &&
      typeof h.mine === 'string' && saved.text.slice(h.from, h.to) === h.external);
    if (valid) this.replace(new MergeDraft(saved.text, saved.conflicts).merge(saved.text, text).conflicts, text);
  }
  resolve(id: number, choice: 'mine' | 'external' | 'both', text: string, eol: string) {
    const h = this.items.find(item => item.id === id);
    if (!h || text.slice(h.from, h.to) !== h.external) return;
    const selected = choice === 'both' ? keepBoth(h.mine, h.external, eol) : choice === 'mine' ? h.mine : h.external;
    return text.slice(0, h.from) + selected + text.slice(h.to);
  }
  snapshot(text: string) { return new MergeDraft(text, this.items); }
}

export class MergeDraft {
  readonly mine: string;
  constructor(private readonly working: string, private readonly unresolved: Conflict[]) {
    this.mine = applyAlternatives(working, unresolved);
  }
  merge(base: string | undefined, disk: string, eol = disk.includes('\r\n') ? '\r\n' : '\n'): MergeResult {
    const normalized = (s: string) => s.replace(/\r?\n/g, eol);
    const whole = () => ({ text: disk, conflicts: [{ from: 0, to: disk.length, mine: normalized(this.mine), external: disk }] });
    if (base === undefined) return whole();
    const result = merge3(normalized(base), normalized(this.working), disk);
    if (!this.unresolved.length) return result;
    const old = lines(this.working), offsets = [0];
    for (const line of old) offsets.push(offsets[offsets.length - 1] + line.length);
    const edits = changes(old, lines(result.text), false).map(e => ({
      rangeOffset: offsets[e.from], rangeLength: offsets[e.to] - offsets[e.from], text: e.text,
    }));
    const remaining = moveConflicts(this.unresolved, this.working, edits);
    const conflicts = [...remaining, ...result.conflicts].sort((a, b) => a.from - b.from || a.to - b.to);
    // Two independent rounds now contest the same region. Retain the complete alternatives.
    if (conflicts.some((h, i) => i > 0 && conflicts[i - 1].to >= h.from)) return whole();
    return { text: result.text, conflicts };
  }
}

/** One minimal edit, keeping both CRLF bytes in the same range for TextDocument.positionAt. */
export function replacement(old: string, next: string) {
  let from = 0, tail = 0;
  const max = Math.min(old.length, next.length);
  while (from < max && old.charCodeAt(from) === next.charCodeAt(from)) from++;
  if (from && old[from - 1] === '\r' && old[from] === '\n') from--;
  while (tail < max - from && old.charCodeAt(old.length - 1 - tail) === next.charCodeAt(next.length - 1 - tail)) tail++;
  if (tail && old[old.length - tail] === '\n' && old[old.length - tail - 1] === '\r') tail--;
  return { from, to: old.length - tail, text: next.slice(from, next.length - tail) };
}
