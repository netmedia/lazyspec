// Measure the rendered block and inline change decorations for both minimap views.
import type { ChangeKind } from '../changes/types';
import type { Bounds } from './geometry';

export interface ChangeBand extends Bounds {
  kind: ChangeKind;
  /** Committed on the compared branch: painted in the branch colour, under working edits. */
  branch?: true;
  /** `area` fills the width without a gutter tick. */
  block?: 'full' | 'gutter' | 'area';
  inline?: number;
  withinChangedBlock?: true;
  /** One tone of a gutter tick shared by several, top to bottom; the band itself covers the whole block. */
  part?: { index: number; count: number };
  /** Another tone of a change that is already counted. */
  uncounted?: true;
}

interface ChangeGeometry {
  inColumn: (rect: DOMRect) => boolean;
  page: (rect: DOMRect) => Bounds;
}

const CHANGED_BLOCK = '.md-change-block[data-kind="changed"]';
const FULL_BLOCK_CHANGE = '.md-change-block[data-kind]:not([data-kind="changed"]), .md-change-deletion';
const BLOCK_CHANGE = `${CHANGED_BLOCK}, ${FULL_BLOCK_CHANGE}`;
const INLINE_CHANGE = '.md-change-inserted, .md-change-removed, .md-change-link';

const branchOf = (el: Element) => el.classList.contains('md-change-branch') ? { branch: true as const } : {};
// Removed words carry the branch class on their wrapper; a branch block around a working edit does not count.
// A property row has one origin, so its class covers the values.
const inlineBranch = (el: Element) => { const tagged = el.closest('.md-change-branch'); return !!tagged && !tagged.matches('.md-change-block:not(.md-change-property)'); };
const isKind = (kind: string | undefined): kind is ChangeKind => kind === 'added' || kind === 'removed' || kind === 'changed' || kind === 'moved';
/** The kind of an uncommitted change on a block that also has committed ones. */
const mixedKind = (el: HTMLElement) => el.classList.contains('md-change-branch') && isKind(el.dataset.workingKind) ? el.dataset.workingKind : undefined;
/** Inside a block painted as one full band. A mixed block, or a changed cell in an added row, keeps its words in their own colours. */
const inFullBlock = (el: Element) => { const block = el.closest<HTMLElement>(BLOCK_CHANGE); return !!block?.matches(FULL_BLOCK_CHANGE) && !mixedKind(block); };

/** Gutter tones of a working changed block: red for removals, green for additions, both when text or a hidden value was replaced. */
function gutterKinds(el: Element): ChangeKind[] {
  const edits = Array.from(el.querySelectorAll(INLINE_CHANGE)).filter(mark => !inlineBranch(mark));
  const replaced = !edits.length || edits.some(mark => mark.classList.contains('md-change-link'));
  const removed = replaced || edits.some(mark => mark.classList.contains('md-change-removed'));
  const added = replaced || edits.some(mark => mark.classList.contains('md-change-inserted'));
  return [...(removed ? ['removed' as const] : []), ...(added ? ['added' as const] : [])];
}

/** Gutter tick tones of a block, committed work first. */
function gutterTones(el: HTMLElement, kind: ChangeKind): Pick<ChangeBand, 'kind' | 'branch' | 'uncounted'>[] {
  const mixed = mixedKind(el);
  const branch = el.classList.contains('md-change-branch') ? [{ kind: 'changed' as const, branch: true as const }] : [];
  if (branch.length && !mixed) return branch;
  const working = mixed === 'moved' || mixed === 'added' ? [mixed] : mixed || kind === 'changed' ? gutterKinds(el) : [kind];
  return [...branch, ...working.map((tone, i) => ({ kind: tone, ...(i ? { uncounted: true as const } : {}) }))];
}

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
  const properties = root.closest('.md-page')?.parentElement?.querySelector(':scope > .md-change-properties');
  yield;
  const blocks = root.querySelectorAll<HTMLElement>(BLOCK_CHANGE);
  const propertyBlocks = properties?.querySelectorAll<HTMLElement>(BLOCK_CHANGE) ?? [];
  for (const el of [...blocks, ...propertyBlocks]) {
    yield;
    const kind = el.classList.contains('md-change-deletion') ? 'removed' : el.dataset.kind;
    if (!isKind(kind)) continue;
    const r = el.getBoundingClientRect();
    if (!c.inColumn(r)) continue;
    const bounds = c.page(r), mixed = mixedKind(el);
    if (kind !== 'changed' && !mixed) { add({ ...bounds, kind, block: 'full', ...branchOf(el) }); continue; }
    if (mixed === 'moved') add({ ...bounds, kind: mixed, block: 'area', uncounted: true });
    const tones = gutterTones(el, kind);
    tones.forEach((tone, index) => add({ ...bounds, ...tone, block: 'gutter', ...(tones.length > 1 ? { part: { index, count: tones.length } } : {}) }));
  }
  const owners = new Map<Element, { bounds: Bounds; lineHeight: number }>();
  let inline = 0;
  yield;
  for (const el of [...root.querySelectorAll(INLINE_CHANGE), ...(properties?.querySelectorAll(INLINE_CHANGE) ?? [])]) {
    yield;
    if (inFullBlock(el)) continue;
    const changed = el.closest('.md-change-block');
    const owner = el.parentElement?.closest(leafSelector) ?? changed ?? root;
    let line = owners.get(owner);
    if (!line) {
      line = { bounds: c.page(owner.getBoundingClientRect()), lineHeight: lineHeightOf(owner) };
      owners.set(owner, line);
    }
    const kind = el.classList.contains('md-change-removed') ? 'removed' : 'added';
    const branch = inlineBranch(el) ? { branch: true as const } : {};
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
