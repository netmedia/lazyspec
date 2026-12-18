// Assign exact Markdown source replacements to the change cards that own them.
import type { ReviewRange } from '../../protocol';
import { align } from '../compare/align';
import type { Change } from './types';
import { textDiff } from './words';

type ReviewHunk = { change: Change; ranges: ReviewRange[] };
type Token = { key: string; from: number; to: number; line: number; owner?: number; numberingOwner?: number; markerLength: number };
type Span = Pick<Token, 'from' | 'to' | 'owner' | 'line'>;

/** A line shared by several rendered edits (e.g. table cells) is one source hunk. */
function lineOwners(changes: Change[], before: number, after: number) {
  const base = new Array<number | undefined>(before);
  const current = new Array<number | undefined>(after);
  const parents = changes.map((_, i) => i);
  function root(i: number): number {
    while (i !== parents[i]) { parents[i] = parents[parents[i]]; i = parents[i]; }
    return i;
  }
  function claim(owners: (number | undefined)[], lines: Change['lines'], id: number) {
    for (let line = Math.max(0, lines.from - 1); line < Math.min(owners.length, lines.to); line++) {
      const previous = owners[line];
      if (previous !== undefined) parents[root(id)] = root(previous);
      owners[line] = id;
    }
  }
  changes.forEach((c, i) => {
    if (c.baseLines) claim(base, c.baseLines, i);
    if (c.kind !== 'removed') claim(current, c.lines, i);
  });
  return { base: base.map(i => i === undefined ? undefined : root(i)),
    current: current.map(i => i === undefined ? undefined : root(i)), group: parents.map(root) };
}

function numberingOwners(changes: Change[], groups: number[], count: number) {
  const edges = changes.flatMap((change, i) => {
    if (change.kind !== 'moved' || change.detail !== 'list' || !change.baseLines) return [];
    return [{ line: Math.min(change.baseLines.from, change.lines.from) - 1, i, start: true },
      { line: Math.min(count, Math.max(change.baseLines.to, change.lines.to)), i, start: false }];
  }).sort((a, b) => a.line - b.line);
  const owners: (number | undefined)[] = [];
  const active = new Set<number>();
  let previous = 0;
  for (const edge of edges) {
    // Overlapping moves leave ambiguous renumbering as an explicit source edit.
    if (active.size === 1) {
      const [id] = active;
      for (let line = previous; line < edge.line; line++) owners[line] = groups[id];
    }
    if (edge.start) active.add(edge.i); else active.delete(edge.i);
    previous = edge.line;
  }
  return owners;
}

function tokens(lines: string[], numbering: (number | undefined)[], owners: (number | undefined)[], changes: Change[], side: string): Token[] {
  const result: Token[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const text = lines[i], owner = owners[i];
    const last = result.at(-1);
    if (owner !== undefined && last?.owner === owner && owners[i - 1] === owner) last.to = offset + text.length;
    else if (owner !== undefined || text.trim()) {
      // Paired semantic ranges remain anchors when rewritten. Moves have two distinct locations.
      const numberingOwner = numbering[i];
      const markerLength = numberingOwner === undefined ? 0 : /^\s*\d{1,9}(?=[.)]\s)/.exec(text)?.[0].length ?? 0;
      const key = owner === undefined ? 'text:' + text.slice(markerLength) : `card:${owner}:${changes[owner].kind === 'moved' ? side : ''}`;
      result.push({ key, owner, numberingOwner, markerLength, from: offset, to: offset + text.length, line: i + 1 });
    }
    offset += text.length + 1;
  }
  return result;
}

/** Divide a gap at card boundaries, assigning each inserted/deleted block its separator. */
function spans(items: Token[], start: number, end: number, hasRightAnchor: boolean, line: number): Span[] {
  if (!items.length) return start < end ? [{ from: start, to: end, line }] : [];
  return items.map((item, i) => ({ owner: item.owner, line: item.line,
    from: i === 0 ? start : hasRightAnchor ? item.from : items[i - 1].to,
    to: i + 1 === items.length ? end : hasRightAnchor ? items[i + 1].from : item.to }));
}

/** Keep changes on opposite sides of the same surviving line independent, including its final newline. */
function sourceEdits(base: string, current: string, a: Token[], b: Token[],
  emit: (range: ReviewRange, owner: number | undefined, line: number) => void) {
  let ai = 0, bi = 0, fromA = 0, fromB = 0;
  function gap(endA: number, endB: number, nextA: number, nextB: number, hasRightAnchor: boolean) {
    if (ai === nextA && bi === nextB && base.slice(fromA, endA) === current.slice(fromB, endB)) return;
    const old = a.slice(ai, nextA), fresh = b.slice(bi, nextB);
    const leadingA = old[0]?.from ?? endA, leadingB = fresh[0]?.from ?? endB;
    const trailingA = old.at(-1)?.to ?? fromA, trailingB = fresh.at(-1)?.to ?? fromB;
    // Leave the common separator outside the hunk. At EOF the existing final newline stays at EOF.
    const prefix = () => {
      while (fromA < Math.min(leadingA, endA) && fromB < Math.min(leadingB, endB) && base[fromA] === current[fromB]) { fromA++; fromB++; }
    };
    const suffix = () => {
      while (endA > Math.max(trailingA, fromA) && endB > Math.max(trailingB, fromB) && base[endA - 1] === current[endB - 1]) { endA--; endB--; }
    };
    if (hasRightAnchor) { prefix(); suffix(); } else { suffix(); prefix(); }
    const left = spans(old, fromA, endA, hasRightAnchor, a[ai]?.line ?? 1);
    const right = spans(fresh, fromB, endB, hasRightAnchor, b[bi]?.line ?? (b.at(-1)?.line ?? 0) + 1);
    for (let i = 0; i < Math.max(left.length, right.length); i++) {
      const x = left[i], y = right[i];
      const range = { baseFrom: x?.from ?? endA, baseTo: x?.to ?? endA, from: y?.from ?? endB, to: y?.to ?? endB };
      if (x && y && x.owner !== y.owner) {
        emit({ ...range, to: range.from }, x.owner, y.line);
        emit({ ...range, baseFrom: range.baseTo }, y.owner, y.line);
      } else emit(range, x?.owner ?? y?.owner, y?.line ?? b[bi]?.line ?? x?.line ?? 1);
    }
  }
  for (const pair of align(a.map(t => t.key), b.map(t => t.key))) {
    if (pair.kind !== 'equal') continue;
    const x = a[pair.original!], y = b[pair.modified!];
    gap(x.from, y.from, pair.original!, pair.modified!, true);
    // A moved ordered item also owns the renumbering of the items it passed.
    let xStart = x.from, yStart = y.from;
    if (x.markerLength && y.markerLength && x.numberingOwner === y.numberingOwner) {
      xStart += x.markerLength; yStart += y.markerLength;
      emit({ baseFrom: x.from, baseTo: xStart, from: y.from, to: yStart }, x.numberingOwner, y.line);
    }
    emit({ baseFrom: xStart, baseTo: x.to, from: yStart, to: y.to }, x.owner, y.line);
    ai = pair.original! + 1; bi = pair.modified! + 1; fromA = x.to; fromB = y.to;
  }
  gap(base.length, current.length, a.length, b.length, false);
}

function sourceCard(line: number, kind: Change['kind'], members: Change[], anchor: number): Change {
  const lines = { from: line, to: line };
  return { id: 0, kind, from: members[0]?.from ?? anchor, to: members.at(-1)?.to ?? anchor, lines,
    note: `Markdown source · line ${line}`, inserted: members.flatMap(c => c.inserted), removed: members.flatMap(c => c.removed) };
}

function preview(source: string, from: number, to: number) {
  if (from === to) return '∅';
  const sample = source.slice(from, Math.min(to, from + 120));
  const visible = sample.replace(/\n/g, '↵').replace(/\t/g, '⇥');
  return (visible.trim() ? visible : visible.replace(/ /g, '·')) + (to - from > sample.length ? '…' : '');
}

/** A paragraph or code fence may span several independent source hunks. Keep each run selectable. */
function splitBlock(hunk: ReviewHunk, base: string, current: string): ReviewHunk[] {
  const { change, ranges } = hunk;
  if (change.kind !== 'changed' || (change.detail !== 'code' && change.detail !== 'text') || ranges.length !== 1 ||
      change.lines.from === change.lines.to && change.baseLines?.from === change.baseLines?.to) return [hunk];
  const block = ranges[0];
  const before = base.slice(block.baseFrom, block.baseTo), after = current.slice(block.from, block.to);
  const sourceTokens = (text: string) => tokens(text.split('\n'), [], [], [], '');
  const runs: { range: ReviewRange; line: number }[] = [];
  sourceEdits(before, after, sourceTokens(before), sourceTokens(after), (range, _owner, line) => {
    if (before.slice(range.baseFrom, range.baseTo) === after.slice(range.from, range.to)) return;
    const previous = runs.at(-1)?.range;
    if (previous && previous.baseTo === range.baseFrom && previous.to === range.from) {
      previous.baseTo = range.baseTo; previous.to = range.to;
    } else runs.push({ range, line });
  });
  if (runs.length < 2) return [hunk];
  const code = change.detail === 'code';
  const bodyStart = code ? after.indexOf('\n') + 1 : 0;
  const bodyEnd = code ? after.lastIndexOf('\n') : after.length;
  const literal = bodyEnd - bodyStart === change.to - change.from - 2;
  return runs.map(({ range: r, line }) => {
    const sourceLine = Math.min(change.lines.to, change.lines.from + line - 1);
    const card: Change = { ...change, lines: { from: sourceLine, to: sourceLine }, note: `Markdown source · line ${sourceLine}`,
      inserted: [], removed: [], removedMarkdown: before.slice(r.baseFrom, r.baseTo), removedNodes: undefined };
    if (literal && r.from >= bodyStart && r.to <= bodyEnd) {
      Object.assign(card, textDiff(card.removedMarkdown!, after.slice(r.from, r.to), change.from + 1 + r.from - bodyStart, code));
    }
    card.previousValue = preview(before, r.baseFrom, r.baseTo);
    card.currentValue = preview(after, r.from, r.to);
    return { change: card, ranges: [{ baseFrom: block.baseFrom + r.baseFrom, baseTo: block.baseFrom + r.baseTo,
      from: block.from + r.from, to: block.from + r.to }] };
  });
}

// A source hunk can cover an entire paragraph. Preserve equal tokens between working edits
// so a mixed paragraph never replaces its unchanged committed words during review.
function changedSourceRanges(range: ReviewRange, head: string, current: string): ReviewRange[] {
  if (range.from === range.to || range.baseFrom === range.baseTo) return [range];
  const tokenize = (text: string) => text.match(/[\p{L}\p{M}\p{N}_]+|\s+|[^\s]/gu) ?? [];
  const before = tokenize(head.slice(range.baseFrom, range.baseTo));
  const after = tokenize(current.slice(range.from, range.to));
  const edits: ReviewRange[] = [];
  let baseAt = range.baseFrom, at = range.from;
  let run: ReviewRange | undefined;
  for (const pair of align(before, after)) {
    if (pair.kind === 'equal') run = undefined;
    else if (!run) {
      run = { baseFrom: baseAt, baseTo: baseAt, from: at, to: at };
      edits.push(run);
    }
    if (pair.original !== undefined) baseAt += before[pair.original].length;
    if (pair.modified !== undefined) at += after[pair.modified].length;
    if (run) { run.baseTo = baseAt; run.to = at; }
  }
  // Token alignment separates distant edits. Narrow replacements inside a word as well.
  for (const edit of edits) {
    if (edit.from === edit.to || edit.baseFrom === edit.baseTo) continue;
    const old = Array.from(head.slice(edit.baseFrom, edit.baseTo));
    const fresh = Array.from(current.slice(edit.from, edit.to));
    let first = 0, last = 0;
    const common = Math.min(old.length, fresh.length);
    while (first < common && old[first] === fresh[first]) {
      const width = old[first++].length;
      edit.baseFrom += width; edit.from += width;
    }
    while (last < common - first && old[old.length - last - 1] === fresh[fresh.length - last - 1]) {
      last++;
      const width = old[old.length - last].length;
      edit.baseTo -= width; edit.to -= width;
    }
  }
  return edits;
}

/** All offsets are UTF-16 offsets into LF-normalized source, never ProseMirror positions. */
export function reviewHunks(base: string, current: string, changes: Change[], positionAtLine = (_line: number) => 0): ReviewHunk[] {
  // Source-only projections identify committed spelling changes. Ordinary review already
  // finds unowned source edits in HEAD, including whitespace within an edited line.
  changes = changes.filter(change => change.detail !== 'source' || change.origin === 'branch');
  const committed = changes.filter(change => change.origin === 'branch');
  if (!committed.length) return workingHunks(base, current, changes, positionAtLine);
  // In branch mode base is HEAD. Only HEAD-relative changes may own source edits.
  base = base.replace(/\r\n/g, '\n');
  current = current.replace(/\r\n/g, '\n');
  const editable = workingHunks(base, current, changes.filter(change => change.origin !== 'branch'), positionAtLine);
  for (const hunk of editable) hunk.ranges = hunk.ranges.flatMap(range => changedSourceRanges(range, base, current));
  const cards = [...committed.map(change => ({ change, ranges: [] })), ...editable];
  cards.sort((a, b) => a.change.from - b.change.from || a.change.lines.from - b.change.lines.from);
  return cards.map((card, i) => ({ ...card, change: { ...card.change, id: i + 1 } }));
}

function workingHunks(base: string, current: string, changes: Change[], positionAtLine: (line: number) => number): ReviewHunk[] {
  base = base.replace(/\r\n/g, '\n');
  current = current.replace(/\r\n/g, '\n');
  if (base === current) return [];
  if (!base || !current) {
    const kind = base ? 'removed' : 'added';
    const change = changes.length === 1 ? { ...changes[0] } : sourceCard(1, kind, changes, 0);
    change.kind = kind;
    change.id = 1;
    change.note = base ? 'Entire document removed' : 'Entire document added';
    if (base) change.removedMarkdown = base;
    return [{ change, ranges: [{ baseFrom: 0, baseTo: base.length, from: 0, to: current.length }] }];
  }
  const a = base.split('\n'), b = current.split('\n');
  const owners = lineOwners(changes, a.length, b.length);
  const groups = new Map<number, Change[]>();
  owners.group.forEach((id, i) => {
    const group = groups.get(id);
    if (group) group.push(changes[i]); else groups.set(id, [changes[i]]);
  });
  const numbering = numberingOwners(changes, owners.group, Math.max(a.length, b.length));
  const hunks = new Map<number, ReviewHunk>();
  const rawCards = new Set<ReviewHunk>();
  let next = changes.length;
  let last: ReviewHunk | undefined;
  sourceEdits(base, current, tokens(a, numbering, owners.base, changes, 'base'), tokens(b, numbering, owners.current, changes, 'current'), (range, owner, line) => {
    if (base.slice(range.baseFrom, range.baseTo) === current.slice(range.from, range.to)) return;
    let hunk = owner === undefined ? undefined : hunks.get(owner);
    const previous = last?.ranges.at(-1);
    const adjacent = previous && previous.baseTo === range.baseFrom && previous.to === range.from;
    if (owner === undefined && adjacent && last && last.change.id >= changes.length) hunk = last;
    if (!hunk) {
      const members = owner === undefined ? [] : groups.get(owner)!;
      const kind = range.baseFrom === range.baseTo ? 'added' : range.from === range.to ? 'removed' : 'changed';
      const currentLine = Math.min(line, b.length);
      const change = members.length === 1 ? { ...members[0] } : sourceCard(currentLine, members.length ? 'changed' : kind, members, members.length ? 0 : positionAtLine(currentLine));
      const id = owner ?? next++;
      hunk = { change: { ...change, id }, ranges: [] };
      hunks.set(id, hunk);
      if (members.length !== 1) rawCards.add(hunk);
    }
    if (adjacent && hunk === last) { previous.baseTo = range.baseTo; previous.to = range.to; }
    else hunk.ranges.push(range);
    last = hunk;
  });
  for (const { change, ranges } of rawCards) {
    const first = ranges[0];
    change.previousValue = preview(base, first.baseFrom, first.baseTo);
    change.currentValue = preview(current, first.from, first.to);
  }
  // Navigation follows the visible location of a move, regardless of which half occurs first in the source.
  const ordered = [...hunks.values()].flatMap(h => splitBlock(h, base, current)).sort((x, y) => x.change.from - y.change.from || x.change.lines.from - y.change.lines.from);
  ordered.forEach((h, i) => { h.change.id = i + 1; });
  return ordered;
}
