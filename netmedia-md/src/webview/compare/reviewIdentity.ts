// Content-based, revision-scoped identities for compare selections and hover targets.
import type { Change } from '../changes/types';
import type { CompareBlock, CompareRow } from './rows';

const blockKey = (block?: CompareBlock) => block && ('frontmatter' in block ? block.frontmatter : block.key);

export function createReviewKeys() {
  let previous = new Map<string, number>();
  let sequence = 0;
  return (reviews: { change: Change; rows: CompareRow[] }[]): string[] => {
    const present = new Map<string, number>();
    const rowIds = new Map<CompareRow, number>();
    const occurrences = new Map<string, number>();
    const rowId = (row: CompareRow) => {
      const cached = rowIds.get(row);
      if (cached !== undefined) return cached;
      const key = JSON.stringify([blockKey(row.original), blockKey(row.modified)]);
      const id = present.get(key) ?? previous.get(key) ?? ++sequence;
      present.set(key, id);
      rowIds.set(row, id);
      return id;
    };
    const keys = reviews.map(({ change, rows }) => {
      const fresh = rows.find(row => row.modified)?.modified;
      const old = rows.find(row => row.original)?.original;
      const offset = fresh && 'node' in fresh && change.kind !== 'removed' ? change.from - fresh.pos : undefined;
      const line = old && 'node' in old && change.baseLines ? change.baseLines.from - old.lines.from : undefined;
      const key = JSON.stringify([rows.map(rowId), change.kind, change.detail, change.note,
        change.previousValue, change.currentValue, offset, line]);
      const occurrence = occurrences.get(key) ?? 0;
      occurrences.set(key, occurrence + 1);
      return key + ':' + occurrence;
    });
    previous = present;
    return keys;
  };
}
