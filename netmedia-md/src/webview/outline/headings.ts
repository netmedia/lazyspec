// Heading collection, navigation and outline rows. Slugs are shared with the TOC and in-doc anchors.
import type { Node } from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { createSlugger } from '../../shared/slug';
import type { Change } from '../changes/types';
import { revealDetailsAt } from '../markdown/nodes/details';
import { el, svg } from '../menus/popup';
import { rememberReadingJump } from '../reading/anchors';

export interface Heading { level: number; text: string; slug: string; pos: number }
export interface HeadingBranch { parent: number; end: number }
export type SectionTone = 'added' | 'removed' | 'changed';
export interface HeadingOffset { top: number; index: number }

export function* measureHeadingOffsets(view: EditorView, headings: readonly Heading[]): Generator<void, HeadingOffset[]> {
  const offsets: HeadingOffset[] = [];
  let top = -Infinity;
  for (const [index, heading] of headings.entries()) {
    const dom = view.nodeDOM(heading.pos);
    const box = dom instanceof HTMLElement && dom.getClientRects()[0];
    if (box) {
      // In side-by-side cells a later heading can sit higher. The previous heading must cross first.
      top = Math.max(top, box.top + window.scrollY);
      offsets.push({ top, index });
    }
    yield;
  }
  return offsets;
}

export function headingAtOffset(offsets: readonly HeadingOffset[], trigger: number): number {
  let lo = 0, hi = offsets.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (offsets[mid].top <= trigger) lo = mid + 1;
    else hi = mid;
  }
  return offsets[Math.max(0, lo - 1)]?.index ?? -1;
}

/** Parent index and exclusive subtree end for each heading, including skipped levels. */
export function* headingBranches(headings: readonly Heading[]): Generator<void, HeadingBranch[]> {
  const branches: HeadingBranch[] = [];
  const ancestors: number[] = [];
  for (const [index, heading] of headings.entries()) {
    let parent = ancestors.at(-1) ?? -1;
    while (parent >= 0 && headings[parent].level >= heading.level) {
      branches[parent].end = index;
      ancestors.pop();
      parent = ancestors.at(-1) ?? -1;
    }
    ancestors.push(index);
    branches.push({ parent, end: headings.length });
    yield;
  }
  return branches;
}

/** Attribute each range to the headings it intersects, then roll nested changes into their ancestors. */
function* sectionTones(headings: readonly Heading[], branches: readonly HeadingBranch[],
  changes: readonly Pick<Change, 'from' | 'to' | 'kind' | 'detail'>[]): Generator<void, (SectionTone | undefined)[]> {
  const tones: (SectionTone | undefined)[] = new Array(headings.length).fill(undefined);
  const mark = (index: number, tone: SectionTone) => {
    tones[index] = !tones[index] || tones[index] === tone ? tone : 'changed';
  };
  for (const { from, to, kind, detail } of changes) {
    yield;
    if (detail === 'property') continue;
    const tone = kind === 'moved' ? 'changed' : kind;
    let lo = 0, hi = headings.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (headings[mid].pos <= from) lo = mid + 1;
      else hi = mid;
    }
    if (lo > 0) mark(lo - 1, tone);
    for (let index = lo; index < headings.length && headings[index].pos < to; index++) { mark(index, tone); yield; }
  }
  for (let i = headings.length - 1; i >= 0; i--) {
    const tone = tones[i];
    if (tone && branches[i].parent >= 0) mark(branches[i].parent, tone);
    yield;
  }
  return tones;
}

/** Non-empty headings in document order, slugs deduped the GitHub way. */
const indexed = new WeakMap<Node, { found: Heading[]; steps?: Iterator<void> }>();

function* visitHeadings(parent: Node, start: number, found: Heading[], slug: (text: string) => string): Generator<void> {
  let pos = start;
  for (let i = 0; i < parent.childCount; i++) {
    const node = parent.child(i);
    if (node.type.name === 'heading') {
      const text = node.textContent.trim();
      if (text) found.push({ level: node.attrs.level as number, text, slug: slug(text), pos });
    } else if (node.childCount && !node.isTextblock && node.type.name !== 'managedToc') {
      yield* visitHeadings(node, pos + 1, found, slug);
    }
    pos += node.nodeSize;
    yield;
  }
}

/** Concurrent projections share the same resumable traversal of each immutable document. */
export function* headingSteps(doc: Node): Generator<void, Heading[]> {
  let index = indexed.get(doc);
  if (!index) {
    const found: Heading[] = [];
    index = { found, steps: visitHeadings(doc, 0, found, createSlugger()) };
    indexed.set(doc, index);
  }
  while (index.steps) {
    if (index.steps.next().done) index.steps = undefined;
    else yield;
  }
  return index.found;
}

export function collectHeadings(doc: Node): Heading[] {
  const work = headingSteps(doc);
  let result = work.next();
  while (!result.done) result = work.next();
  return result.value;
}

/** Scroll the heading into view and put the caret at its start. Selection only: never changes the document. */
export function goToHeading(view: EditorView, h: Heading) {
  rememberReadingJump(view);
  revealDetailsAt(view, h.pos + 1);
  const dom = view.nodeDOM(h.pos);
  if (view.editable) view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(h.pos + 1))));
  view.dom.focus({ preventScroll: true });
  if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}

interface BranchControls { group: HTMLElement; chevron: HTMLButtonElement; count: HTMLElement }
export interface OutlineRow { slug: string; item: HTMLElement; jump: HTMLButtonElement; dot: HTMLElement; branch?: BranchControls }

export function* renderHeadingRows(list: DocumentFragment, panelId: string, headings: readonly Heading[],
  branches: readonly HeadingBranch[], jump: (slug: string) => void,
  toggleBranch: (index: number, expanded: boolean) => void): Generator<void, OutlineRow[]> {
  const containers: (HTMLElement | DocumentFragment)[] = [];
  const rows: OutlineRow[] = [];
  for (const [i, h] of headings.entries()) {
    const item = el('div', `md-outline-item l${h.level}`);
    item.style.setProperty('--outline-indent', `${(h.level - 1) * 14}px`);
    const b = el('button', 'md-outline-row');
    const dot = el('span', 'md-outline-dot');
    b.append(el('span', 'md-outline-title', h.text), dot);
    b.type = 'button';
    b.title = h.text;
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', () => jump(row.slug));
    const { parent, end } = branches[i];
    const container = containers[parent] ?? list;
    container.append(item);
    containers[i] = container;
    const row: OutlineRow = { item, jump: b, dot, slug: h.slug };
    if (h.level === 2 && end > i + 1) {
      const group = el('div', 'md-outline-branch');
      group.id = `${panelId}-branch-${i}`;
      const chevron = el('button', 'md-outline-chevron');
      chevron.type = 'button';
      chevron.setAttribute('aria-controls', group.id);
      chevron.append(svg('M9 5l7 7-7 7'));
      const count = el('span', 'md-outline-child-count', `+${end - i - 1}`);
      count.setAttribute('aria-hidden', 'true');
      b.insertBefore(count, dot);
      chevron.addEventListener('click', () => toggleBranch(i, group.hidden));
      row.branch = { group, chevron, count };
      containers[i] = group;
      item.append(chevron);
      container.append(group);
    }
    item.append(b);
    rows.push(row);
    yield;
  }
  return rows;
}

export function* updateSectionDots(rows: readonly OutlineRow[], headings: readonly Heading[],
  branches: readonly HeadingBranch[], changes: Parameters<typeof sectionTones>[2]): Generator<void> {
  const tones = yield* sectionTones(headings, branches, changes);
  for (const [index, { jump, dot }] of rows.entries()) {
    const tone = tones[index];
    if (tone) {
      dot.dataset.tone = tone;
      jump.setAttribute('aria-label', `${headings[index].text}, ${tone} content`);
    } else {
      delete dot.dataset.tone;
      jump.removeAttribute('aria-label');
    }
    yield;
  }
}
