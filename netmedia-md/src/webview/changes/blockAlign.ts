// Align exact anchors, then match compatible replacements within each unmatched gap.
import type { Node as PMNode } from '@tiptap/pm/model';
import { align, type Pair } from '../compare/align';

type Block = { key: string; node: PMNode };

function similarity(x: Set<string>, y: Set<string>): number {
  let common = 0;
  for (const word of x) if (y.has(word)) common++;
  return 1 + 4 * common / Math.max(1, x.size + y.size - common);
}

export function alignBlocks(a: Block[], b: Block[]): Pair[] {
  const words = (node: PMNode) => new Set(node.textContent.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
  const left = a.map(x => words(x.node)), right = b.map(x => words(x.node));
  return alignReplacements(a.map(x => x.key), b.map(x => x.key), (i, j) => {
    const x = a[i].node, y = b[j].node;
    return x.type.name === y.type.name && (x.type.name !== 'heading' || x.attrs.level === y.attrs.level)
      ? similarity(left[i], right[j]) : 0;
  }, true);
}

export function alignReplacements(a: string[], b: string[], matchScore: (i: number, j: number) => number, moves = false): Pair[] {
  const exact = align(a, b);
  const oldKeys = new Set(exact.filter(p => p.kind !== 'equal' && p.original !== undefined).map(p => a[p.original!]));
  const newKeys = new Set(exact.filter(p => p.kind !== 'equal' && p.modified !== undefined).map(p => b[p.modified!]));
  const result: Pair[] = [];
  let left = 0, right = 0;
  const gap = (endA: number, endB: number) => {
    const width = endB - right + 1, height = endA - left + 1;
    // Do not match moved exact blocks as replacements. Prefer the most similar same-type block.
    const score = (i: number, j: number) => moves && (newKeys.has(a[i]) || oldKeys.has(b[j])) ? 0 : matchScore(i, j);
    if (width * height > 100_000) {
      while (left < endA && right < endB) {
        if (score(left, right)) result.push({ kind: 'changed', original: left++, modified: right++ });
        else {
          result.push({ kind: 'deleted', original: left++ });
          result.push({ kind: 'added', modified: right++ });
        }
      }
    } else {
      const scores = new Float32Array(width * height);
      const startA = left, startB = right;
      for (let i = height - 2; i >= 0; i--) for (let j = width - 2; j >= 0; j--) {
        const at = i * width + j;
        const match = score(startA + i, startB + j);
        scores[at] = Math.max(scores[at + width], scores[at + 1], match + scores[at + width + 1]);
      }
      while (left < endA && right < endB) {
        const at = (left - startA) * width + right - startB;
        const match = score(left, right);
        if (match && scores[at] <= match + scores[at + width + 1] + 0.00001) {
          result.push({ kind: 'changed', original: left++, modified: right++ });
        } else if (scores[at + width] >= scores[at + 1]) result.push({ kind: 'deleted', original: left++ });
        else result.push({ kind: 'added', modified: right++ });
      }
    }
    while (left < endA) result.push({ kind: 'deleted', original: left++ });
    while (right < endB) result.push({ kind: 'added', modified: right++ });
  };
  for (const p of exact) {
    if (p.kind !== 'equal') continue;
    gap(p.original!, p.modified!);
    result.push(p);
    left++; right++;
  }
  gap(a.length, b.length);
  return result;
}
