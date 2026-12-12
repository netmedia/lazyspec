// Read-only comparison rows projected from the shared document diff and block alignment.
import { docFromJSON, parse, splitFrontmatter } from '../markdown/markdown';
import { setRefDefs } from '../markdown/nodes/links';
import { alignBlocks } from '../changes/blockAlign';
import { blocks, computeChanges, propertyEntries, type Block } from '../changes/diff';
import type { Change, ChangeKind } from '../changes/types';
import { align } from './align';

export type CompareBlock = Block | { key: string; frontmatter: string; property?: string };
export type CompareRow = { original?: CompareBlock; modified?: CompareBlock; kind: ChangeKind | 'equal'; changes: Change[] };

function propertyBlocks(text: string): CompareBlock[] {
  const entries = propertyEntries(text);
  return entries.length ? entries.map(({ prop, md }) => ({ key: prop.key, property: prop.key, frontmatter: md }))
    : text ? [{ key: text, frontmatter: text.trimEnd() }] : [];
}

export function buildCompareRows(original: string, modified: string): CompareRow[] {
  const a = splitFrontmatter(original.replace(/\r\n/g, '\n'));
  const b = splitFrontmatter(modified.replace(/\r\n/g, '\n'));
  const beforeDoc = docFromJSON(parse(a.body));
  const before = blocks(beforeDoc, a.body, a.frontmatter.split('\n').length - 1);
  const afterDoc = docFromJSON(parse(b.body));
  const after = blocks(afterDoc, b.body, b.frontmatter.split('\n').length - 1);
  const { changes } = computeChanges(afterDoc, original, modified);
  setRefDefs(b.body);
  const leftProps = propertyBlocks(a.frontmatter), rightProps = propertyBlocks(b.frontmatter);
  const propertyChanges = new Map(changes.filter(c => c.detail === 'property').map(c => [c.note, c]));
  const rows: CompareRow[] = [];
  for (const pair of align(leftProps.map(p => p.key), rightProps.map(p => p.key))) {
    const left = pair.original === undefined ? undefined : leftProps[pair.original];
    const right = pair.modified === undefined ? undefined : rightProps[pair.modified];
    // A key replacement is two distinct property changes, never a renamed key.
    const old = left && propertyChanges.get(left.key), fresh = right && propertyChanges.get(right.key);
    if (left && right && left.key !== right.key) {
      rows.push({ original: left, kind: 'removed', changes: old ? [old] : [] }, { modified: right, kind: 'added', changes: fresh ? [fresh] : [] });
    } else {
      const change = fresh ?? old;
      const kind = change?.kind ?? (left && right ? 'equal' : left ? 'removed' : 'added');
      rows.push({ original: left, modified: right, kind, changes: change ? [change] : [] });
    }
  }
  const oldRows = new Map<Block, CompareRow>(), newRows = new Map<Block, CompareRow>();
  for (const pair of alignBlocks(before, after)) {
    const left = pair.original === undefined ? undefined : before[pair.original];
    const right = pair.modified === undefined ? undefined : after[pair.modified];
    const row: CompareRow = { original: left, modified: right, kind: pair.kind === 'deleted' ? 'removed' : pair.kind, changes: [] };
    if (left) oldRows.set(left, row);
    if (right) newRows.set(right, row);
    rows.push(row);
  }
  const containing = (items: Block[], value: number, start: (block: Block) => number) => {
    let lo = 0, hi = items.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (start(items[mid]) <= value) lo = mid + 1;
      else hi = mid;
    }
    return items[lo - 1];
  };
  for (const change of changes) {
    if (change.detail === 'property') continue;
    const oldBlock = change.baseLines && containing(before, change.baseLines.from, block => block.lines.from);
    const old = oldBlock && oldRows.get(oldBlock);
    const fresh = change.kind !== 'removed' && newRows.get(containing(after, change.from, block => block.pos));
    const linked = new Set([old, fresh]);
    if (oldBlock && change.blockCount && change.baseLines) {
      const start = before.indexOf(oldBlock);
      for (let i = start + 1; i < before.length && before[i].lines.from <= change.baseLines.to; i++) linked.add(oldRows.get(before[i]));
    }
    for (const row of linked) {
      if (!row || row.kind === 'equal') continue;
      row.changes.push(change);
      if (change.kind === 'moved' && (!row.original || !row.modified)) row.kind = 'moved';
    }
  }
  // The shared core intentionally ignores property order; keep those rows neutral.
  for (const row of rows) {
    if (!row.changes.length && (row.original && 'property' in row.original || row.modified && 'property' in row.modified)) row.kind = 'equal';
  }
  return rows;
}
