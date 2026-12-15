// Measure the rendered block and inline change decorations for both minimap views.
import type { ChangeKind } from '../changes/types';
import type { Bounds } from './geometry';

export interface ChangeBand extends Bounds {
  kind: ChangeKind;
  /** Committed on the compared branch: painted in the branch colour, under working edits. */
  branch?: true;
  block?: 'full' | 'gutter';
  inline?: number;
  withinChangedBlock?: true;
}

interface ChangeGeometry {
  inColumn: (rect: DOMRect) => boolean;
  page: (rect: DOMRect) => Bounds;
}

const CHANGED_BLOCK = '.md-change-block[data-kind="changed"]';
const FULL_BLOCK_CHANGE = '.md-change-block[data-kind]:not([data-kind="changed"]), .md-change-deletion';
const BLOCK_CHANGE = `${CHANGED_BLOCK}, ${FULL_BLOCK_CHANGE}`;
const INLINE_CHANGE = '.md-change-inserted, .md-change-removed';

const branchOf = (el: Element) => el.classList.contains('md-change-branch') ? { branch: true as const } : {};

/** Use visual fragments for wrapped inline edits, aligned to the containing line. */
export function* measureChanges(
  root: HTMLElement, c: ChangeGeometry, leafSelector: string, lineHeightOf: (el: Element) => number,
): Generator<void, { changes: ChangeBand[]; maxChangeHeight: number }> {
  const changes: ChangeBand[] = [];
  let maxChangeHeight = 0;
  const add = (band: ChangeBand) => {
    maxChangeHeight = Math.max(maxChangeHeight, band.height);
    changes.push(band);
  };
  const sibling = root.closest('.md-page')?.previousElementSibling;
  const properties = sibling?.matches('.md-change-properties') ? sibling : undefined;
  yield;
  const blocks = root.querySelectorAll<HTMLElement>(BLOCK_CHANGE);
  const propertyBlocks = properties?.querySelectorAll<HTMLElement>(BLOCK_CHANGE) ?? [];
  for (const el of [...blocks, ...propertyBlocks]) {
    yield;
    const kind = el.classList.contains('md-change-deletion') ? 'removed' : el.dataset.kind;
    if (kind !== 'added' && kind !== 'removed' && kind !== 'changed' && kind !== 'moved') continue;
    const r = el.getBoundingClientRect();
    if (c.inColumn(r)) add({ ...c.page(r), kind, block: kind === 'changed' ? 'gutter' : 'full', ...branchOf(el) });
  }
  const owners = new Map<Element, { bounds: Bounds; lineHeight: number }>();
  let inline = 0;
  yield;
  for (const el of [...root.querySelectorAll(INLINE_CHANGE), ...(properties?.querySelectorAll(INLINE_CHANGE) ?? [])]) {
    yield;
    if (el.closest(FULL_BLOCK_CHANGE)) continue;
    const changed = el.closest(CHANGED_BLOCK);
    const owner = el.parentElement?.closest(leafSelector) ?? changed ?? root;
    let line = owners.get(owner);
    if (!line) {
      line = { bounds: c.page(owner.getBoundingClientRect()), lineHeight: lineHeightOf(owner) };
      owners.set(owner, line);
    }
    const kind = el.classList.contains('md-change-inserted') ? 'added' : 'removed';
    // Removed words carry the branch class on their wrapper; a branch block around a working edit does not count.
    const tagged = el.closest('.md-change-branch');
    const branch = tagged && !tagged.matches('.md-change-block') ? { branch: true as const } : {};
    for (const r of el.getClientRects()) {
      if (r.height <= 0 || (changed && !c.inColumn(r))) continue;
      const fragment = c.page(r);
      const height = Math.max(r.height, line.lineHeight);
      const centred = fragment.top - (height - r.height) / 2;
      const { top, left, width, height: blockHeight } = line.bounds;
      const band = { top: Math.max(top, Math.min(centred, top + blockHeight - height)), height, kind, inline } as const;
      if (changed) add({ ...band, ...branch, left: fragment.left, width: fragment.width, withinChangedBlock: true });
      else add({ ...band, ...branch, left, width });
    }
    inline++;
  }
  return { changes, maxChangeHeight };
}
