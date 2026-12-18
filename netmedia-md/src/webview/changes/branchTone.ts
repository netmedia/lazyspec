// Combines merge-base and HEAD comparisons in the current document's coordinate space.
import type { Change, ChangeSet } from './types';
import { textDiff } from './words';

type Range = Change['inserted'][number];
type Removal = Change['removed'][number];

function coveredRanges(changes: Change[]): Range[] {
  const ranges = changes.flatMap(change => change.inserted).sort((a, b) => a.from - b.from);
  const merged: Range[] = [];
  for (const { from, to } of ranges) {
    const last = merged.at(-1);
    if (last && last.to >= from) last.to = Math.max(last.to, to);
    else merged.push({ from, to });
  }
  return merged;
}

function branchRanges(range: Range, working: Range[]): Range[] {
  // Skip intervals before this insertion, including ones from an overlapping block.
  let lo = 0, hi = working.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (working[mid].to <= range.from) lo = mid + 1;
    else hi = mid;
  }
  const pieces: Range[] = [];
  let from = range.from;
  for (let i = lo; i < working.length && working[i].from < range.to; i++) {
    if (working[i].from > from) pieces.push({ from, to: working[i].from, origin: 'branch' });
    from = Math.max(from, working[i].to);
  }
  if (from < range.to) pieces.push({ from, to: range.to, origin: 'branch' });
  return pieces;
}

// Repeated identical deletions at a single anchor are separate historical items.
function inventory(keys: string[]): (key: string) => boolean {
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return key => {
    const count = counts.get(key);
    if (!count) return false;
    counts.set(key, count - 1);
    return true;
  };
}

function removedKey(change: Change, at: number, text: string): string {
  // Each property has a separate display row but uses the same editor anchor (zero).
  return JSON.stringify([at, text, change.detail === 'property' ? change.note : null]);
}

function subtractRemovals(runs: string[][], spans: string[], subtract: (text: string, span: string) => string[] | undefined): string[] {
  return spans.filter(span => {
    for (const pieces of runs) {
      for (const [i, text] of pieces.entries()) {
        const remaining = subtract(text, span);
        if (!remaining) continue;
        pieces.splice(i, 1, ...remaining);
        return false;
      }
    }
    return true;
  });
}

function branchRemovals(all: Change[], working: Change[]): (change: Change) => Change['removed'] {
  // Reserve exact matches before consuming a working removal from a longer run.
  const hasAll = inventory(all.flatMap(c => c.removed.map(r => removedKey(c, r.at, r.text))));
  const exact: string[] = [];
  const partial = new Map<number, { spans: string[]; runs: string[][] }>();
  for (const change of working) {
    for (const { at, text } of change.removed) {
      const key = removedKey(change, at, text);
      if (hasAll(key)) exact.push(key);
      else if (text && change.detail !== 'property') {
        const group = partial.get(at) ?? { spans: [], runs: [] };
        group.spans.push(text);
        partial.set(at, group);
      }
    }
  }
  const hasExact = inventory(exact);
  const remaining = new Map<Removal, string[]>();
  for (const change of all) {
    for (const item of change.removed) {
      const matched = hasExact(removedKey(change, item.at, item.text));
      const pieces = matched ? [] : [item.text];
      remaining.set(item, pieces);
      // Property values are separate rows and displayed whole.
      if (!matched && change.detail !== 'property') partial.get(item.at)?.runs.push(pieces);
    }
  }
  for (const { spans, runs } of partial.values()) {
    const unmatched = subtractRemovals(runs, spans, (text, span) => {
      const start = text.indexOf(span);
      if (start >= 0) return [text.slice(0, start), text.slice(start + span.length)].filter(Boolean);
    });
    // HEAD can retain text from both sides of a committed deletion in the same run.
    subtractRemovals(runs, unmatched, (text, span) => {
      if (span.length > text.length) return;
      const { inserted, removed } = textDiff(text, span, 0);
      if (!inserted.length) return removed.map(item => item.text);
    });
  }
  return change => change.removed.flatMap(item => remaining.get(item)!.map(text => ({ ...item, text, origin: 'branch' })));
}

function structuralKey(change: Change): string {
  return JSON.stringify([change.kind, change.detail, change.from, change.to, change.movedFrom,
    change.removedMarkdown, change.note, change.currentValue]);
}

function deletion(change: Change): boolean {
  return change.kind === 'removed' && change.detail !== 'property' && change.removedMarkdown !== undefined;
}

function deletedBlocks(change: Change) {
  return change.removedBlocks ?? [change];
}

function valueKey(change: Change, value: string): string {
  return JSON.stringify([change.detail, change.detail === 'property' ? change.note : change.from, value]);
}

/** Keep all HEAD changes, even when an edit undoes a commit and disappears from the merge-base diff.
 * Split out committed remnants as separate cards so only a working card can own a review action. */
export function classifyBranch(all: ChangeSet, working: ChangeSet): ChangeSet {
  const ranges = coveredRanges(working.changes);
  const remainingRemovals = branchRemovals(all.changes, working.changes);
  const hasStructure = inventory(working.changes.filter(c => !c.inserted.length && !c.removed.length
    && c.currentValue === undefined && c.previousValue === undefined && !deletion(c)).map(structuralKey));
  const values = (field: 'currentValue' | 'previousValue') => inventory(working.changes.flatMap(c =>
    c[field] === undefined ? [] : [valueKey(c, c[field])]));
  const hasCurrent = values('currentValue'), hasPrevious = values('previousValue');
  const hasBlock = inventory(working.changes.filter(deletion).flatMap(c =>
    deletedBlocks(c).map(block => removedKey(c, c.from, block.removedMarkdown!))));
  const changes: Change[] = [];
  for (const change of all.changes) {
    if (deletion(change)) {
      const blocks = deletedBlocks(change);
      const kept = blocks.filter(block => !hasBlock(removedKey(change, change.from, block.removedMarkdown!)));
      if (kept.length === blocks.length) changes.push({ ...change, origin: 'branch' });
      else for (const block of kept) changes.push({
        ...change, ...block, origin: 'branch', baseLines: block.lines, blockCount: undefined, removedBlocks: undefined,
      });
      continue;
    }
    const inserted = change.inserted.flatMap(range => branchRanges(range, ranges));
    const removed = remainingRemovals(change);
    if (change.currentValue !== undefined || change.previousValue !== undefined) {
      const currentValue = change.currentValue !== undefined && !hasCurrent(valueKey(change, change.currentValue)) ? change.currentValue : undefined;
      const previousValue = change.previousValue !== undefined && !hasPrevious(valueKey(change, change.previousValue)) ? change.previousValue : undefined;
      if (currentValue !== undefined || previousValue !== undefined || inserted.length || removed.length)
        changes.push({ ...change, inserted, removed, currentValue, previousValue, origin: 'branch' });
      continue;
    }
    if (!inserted.length && !removed.length &&
        (change.inserted.length || change.removed.length || hasStructure(structuralKey(change)))) continue;
    changes.push({ ...change, inserted, removed, origin: 'branch' });
  }
  for (const change of working.changes) changes.push({
    ...change, origin: 'working',
    inserted: change.inserted.map(range => ({ ...range, origin: 'working' })),
    removed: change.removed.map(item => ({ ...item, origin: 'working' })),
  });
  changes.sort((a, b) => a.from - b.from || Number(b.detail === 'property') - Number(a.detail === 'property') || a.lines.from - b.lines.from);
  const counts: ChangeSet['counts'] = { added: 0, removed: 0, changed: 0, moved: 0 };
  changes.forEach((change, i) => { change.id = i + 1; counts[change.kind]++; });
  return { changes, counts };
}
