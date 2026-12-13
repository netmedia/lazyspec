// Top-level document diff and anchor mapping, using the parsed block nodes held by sync's source map.
import type { Node as PMNode } from '@tiptap/pm/model';

export type Spot = { kind: 'block' | 'deleted' | 'properties'; index: number };

const keys = new WeakMap<PMNode, string>();
function blockKey(node: PMNode): string {
  let key = keys.get(node);
  if (key === undefined) {
    key = JSON.stringify(node.toJSON());
    keys.set(node, key);
  }
  return key;
}

const blocks = (doc: PMNode) => {
  const result: PMNode[] = [];
  doc.forEach(node => result.push(node));
  // The editor always supplies a final empty paragraph where needed for the caret.
  while (result.at(-1)?.type.name === 'paragraph' && !result.at(-1)?.content.size) result.pop();
  return result;
};

/** Longest increasing run of exact matches in document order. Other exact matches are moves. */
function ordered(matches: number[], from: number, to: number): number[] {
  const tails: number[] = [];
  const previous = new Int32Array(to - from).fill(-1);
  for (let i = from; i < to; i++) {
    if (matches[i] < 0) continue;
    let low = 0, high = tails.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (matches[tails[middle]] < matches[i]) low = middle + 1;
      else high = middle;
    }
    previous[i - from] = tails[low - 1] ?? -1;
    tails[low] = i;
  }
  const anchors: number[] = [];
  for (let i = tails.at(-1) ?? -1; i >= 0; i = previous[i - from]) anchors.push(i);
  return anchors.reverse();
}

export function diffBlocks(before: PMNode, after: PMNode) {
  const old = blocks(before), next = blocks(after);
  const mapped = Array<number>(old.length).fill(-1);
  let start = 0, endOld = old.length, endNext = next.length;
  while (start < endOld && start < endNext && old[start].eq(next[start])) {
    mapped[start] = start;
    start++;
  }
  while (endOld > start && endNext > start && old[endOld - 1].eq(next[endNext - 1])) {
    mapped[--endOld] = --endNext;
  }
  const available = new Map<string, { indices: number[]; cursor: number }>();
  for (let i = start; i < endNext; i++) {
    const key = blockKey(next[i]);
    const entry = available.get(key);
    if (entry) entry.indices.push(i);
    else available.set(key, { indices: [i], cursor: 0 });
  }
  const exact = new Set<number>();
  for (let i = start; i < endOld; i++) {
    const entry = available.get(blockKey(old[i]));
    if (!entry || entry.cursor === entry.indices.length) continue;
    mapped[i] = entry.indices[entry.cursor++];
    exact.add(mapped[i]);
  }

  const spots: Spot[] = [];
  const gaps: number[] = [];
  let left = start, right = start;
  for (const anchor of [...ordered(mapped, start, endOld), endOld]) {
    const end = anchor === endOld ? endNext : mapped[anchor];
    const removed: number[] = [];
    for (; left < anchor; left++) if (mapped[left] < 0) removed.push(left);
    let used = 0;
    for (; right < end; right++) {
      spots.push({ kind: 'block', index: right });
      if (!exact.has(right) && used < removed.length) mapped[removed[used++]] = right;
    }
    if (used < removed.length) {
      spots.push({ kind: 'deleted', index: end });
      for (; used < removed.length; used++) gaps[removed[used]] = end;
    }
    left = anchor + 1;
    right = end + 1;
  }
  // Old flashes follow their replacements or moves. A removed target becomes a deletion line.
  const remap = (spot: Spot): Spot | undefined => {
    if (spot.kind === 'properties') return spot;
    if (spot.index === old.length) return { ...spot, index: next.length };
    if (mapped[spot.index] >= 0) return { ...spot, index: mapped[spot.index] };
    const index = gaps[spot.index];
    return index === undefined ? undefined : { kind: 'deleted', index };
  };
  return { spots, remap, count: next.length };
}
