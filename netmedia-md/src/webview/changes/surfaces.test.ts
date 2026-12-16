// Every change state gives the editor, the minimap and the ruler the same colours and count.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { blocks, computeChanges } from './diff';
import { classifyBranch } from './branchTone';
import { reviewHunks } from './reviewHunks';
import { markerColour } from './ruler';
import { showChanges, TrackChanges } from './plugin';
import { extensions } from '../markdown/schema';
import { composeBody, docFromJSON, parse, sourceMap } from '../markdown/markdown';
import { lensChangeCount } from '../minimap/lens';
import { measureChanges, type ChangeBand } from '../minimap/measureChanges';
import { paintRegion, type Palette } from '../minimap/paint';
import type { DocLayout } from '../minimap/measure';

vi.mock('../bridge', () => ({ post: vi.fn() }));

const cleanups: (() => void)[] = [];
afterEach(() => { for (const clean of cleanups.splice(0)) clean(); });

const tone = (band: ChangeBand) => band.branch ? 'branch' : band.kind;

function measure(root: HTMLElement) {
  const steps = measureChanges(root, { inColumn: () => true, page: () => ({ top: 0, left: 0, width: 100, height: 20 }) }, 'p, li, td', () => 20);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value.changes;
}

/** `head` makes it a branch comparison; otherwise `base` is the index, HEAD, last save or a commit. */
function review(base: string, current: string, head?: string) {
  const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
  document.body.append(editor.view.dom);
  cleanups.push(() => editor.destroy());
  const doc = editor.state.doc;
  const all = computeChanges(doc, base, current, head !== undefined);
  const projected = head === undefined ? all : classifyBranch(all, computeChanges(doc, head, current, true));
  const changes = reviewHunks(head ?? base, current, projected.changes).map(hunk => hunk.change);
  showChanges(editor, changes, undefined, () => {});
  const dom = editor.view.dom;
  dom.querySelectorAll('.md-change-inserted, .md-change-removed, .md-change-link').forEach(mark => {
    const rects = [new DOMRect(0, 0, 10, 10)];
    mark.getClientRects = () => Object.assign(rects, { item: (i: number) => rects[i] ?? null });
  });
  const bands = measure(dom);
  return {
    dom, changes, bands,
    ruler: changes.map(change => markerColour(change, range => range.to - range.from).tones.join('-')),
    gutter: bands.filter(band => !band.withinChangedBlock && band.block !== 'area').map(tone),
    words: bands.filter(band => band.withinChangedBlock).map(tone),
    count: lensChangeCount(bands, 20, 0, 100),
  };
}

describe('uncommitted changes', () => {
  it.each([
    ['word', 'A old b.', 'A new b.', ['removed', 'added']],
    ['link target', 'See [d](a.md) x.', 'See [d](b.md) x.', ['removed', 'added']],
    ['link target in a list', '- See [d](a.md) x.\n- two', '- See [d](b.md) x.\n- two', ['removed', 'added']],
    ['image source', '![p](a.png)', '![p](b.png)', ['removed', 'added']],
    ['list start number', '1. one\n2. two', '4. one\n5. two', ['removed', 'added']],
    ['emptied table cell', '| A | B |\n| - | - |\n| 1 | word |', '| A | B |\n| - | - |\n| 1 |  |', ['removed']],
  ])('paints one %s change alike in the gutter and the ruler', (_name, before, after, tones) => {
    const { gutter, ruler, count } = review(before + '\n', after + '\n');
    expect(gutter).toEqual(tones);
    expect(ruler).toEqual([tones.join('-')]);
    expect(count).toBe(1);
  });

  it('keeps word colours in a task list that follows a paragraph', () => {
    const { dom, ruler, gutter } = review('P.\n\n- [ ] one old\n- [x] two\n', 'P.\n\n- [ ] one new\n- [x] two\n');
    expect(dom.querySelector('.md-change-inserted')?.textContent).toBe('new');
    expect(dom.querySelector('.md-change-removed')?.textContent).toBe('old');
    expect(dom.querySelector('.md-change-block')?.closest('li')).not.toBeNull();
    expect(ruler).toEqual(['removed-added']);
    expect(gutter).toEqual(['removed', 'added']);
  });

  it('keeps an emptied cell’s old text inside the cell', () => {
    const { dom } = review('| A | B |\n| - | - |\n| 1 | word |\n', '| A | B |\n| - | - |\n| 1 |  |\n');
    expect(dom.querySelector('.md-change-removed')?.closest('td')).not.toBeNull();
  });

  it('marks the list item, not the whole list, for a link in it', () => {
    const { dom } = review('- See [d](a.md) x.\n- two\n', '- See [d](b.md) x.\n- two\n');
    expect(dom.querySelector('.md-change-block')?.tagName).toBe('P');
  });

  it('never paints a whole block for an edit to blank lines', () => {
    const { bands, dom } = review('One.\n\nTwo.\n', 'One.\n\n\nTwo.\n');
    expect(bands.some(band => band.block === 'full')).toBe(false);
    expect(dom.querySelectorAll('.md-change-bare')).toHaveLength(1);
  });
});

describe('committed and uncommitted changes in one block', () => {
  it('shows both origins in the gutter, the words and the count', () => {
    const { gutter, words, ruler, count } = review('One two three.\n', 'One branchy two worked three.\n', 'One branchy two three.\n');
    expect(gutter).toEqual(['branch', 'added']);
    expect(words).toEqual(['branch', 'added']);
    expect(ruler).toEqual(['branch', 'added']);
    expect(count).toBe(2);
  });

  it('keeps a new paragraph green beside a committed removal', () => {
    const { gutter, words, bands } = review('Keep.\n\nGone.\n', 'Keep.\n\nFresh new text.\n', 'Keep.\n');
    expect(gutter).toEqual(['branch', 'added']);
    expect(words.sort()).toEqual(['added', 'branch']);
    expect(bands.some(band => band.block === 'full')).toBe(false);
  });

  it('keeps an uncommitted move of a committed block purple', () => {
    const { gutter, bands } = review('A.\n\nB.\n\nC.\n', 'A.\n\nB.\n\nC.\n\nNew block text.\n', 'New block text.\n\nA.\n\nB.\n\nC.\n');
    expect(gutter).toEqual(['branch', 'moved']);
    expect(bands.filter(band => band.block === 'area').map(tone)).toEqual(['moved']);
  });

  it('paints an uncommitted cell inside a committed row', () => {
    const table = '| A | B |\n| - | - |\n| 1 | 2 |\n';
    expect(review(table, table + '| new | rowx |\n', table + '| new | row |\n').words).toEqual(expect.arrayContaining(['removed', 'added']));
  });
});

it('finds property changes behind the disk banner, in the colour of their origin', () => {
  const host = document.createElement('div');
  const row = (cls: string) => `<div class="md-change-property md-change-block ${cls}" data-kind="changed"><span class="md-change-removed">1</span><span class="md-change-inserted">2</span></div>`;
  host.innerHTML = `<div class="md-props"></div><div class="md-change-properties">${row('')}${row('md-change-branch')}</div>`
    + '<section class="md-disk-banner"></section><div class="md-page"><div id="root"></div></div>';
  for (const mark of host.querySelectorAll('span')) {
    const rects = [new DOMRect(0, 0, 10, 10)];
    mark.getClientRects = () => Object.assign(rects, { item: (i: number) => rects[i] ?? null });
  }
  const bands = measure(host.querySelector<HTMLElement>('#root')!);
  expect(bands.filter(band => band.block === 'gutter').map(tone)).toEqual(['removed', 'added', 'branch']);
  expect(bands.filter(band => band.withinChangedBlock).map(tone)).toEqual(['removed', 'added', 'branch', 'branch']);
});

describe('shared gutter tick', () => {
  const part = (index: number, kind: ChangeBand['kind']): ChangeBand =>
    ({ kind, top: 500, left: 0, width: 100, height: 500, block: 'gutter', part: { index, count: 2 }, ...(index ? { uncounted: true as const } : {}) });
  const changes = [part(0, 'removed'), part(1, 'added')];

  it('counts once wherever the lens crosses the block', () => {
    expect(lensChangeCount(changes, 500, 510, 600)).toBe(1);
    expect(lensChangeCount(changes, 500, 900, 990)).toBe(1);
  });

  it('keeps both tones apart on a very long document', () => {
    const rects: { colour: unknown; y: number; h: number }[] = [];
    let path: { y: number; h: number }[] = [];
    const ctx = { fillStyle: '' as unknown, globalAlpha: 1, setTransform() {}, clearRect() {}, save() {}, restore() {}, clip() {},
      beginPath() { path = []; }, rect(_x: number, y: number, _w: number, h: number) { path.push({ y, h }); },
      fill() { for (const r of path) rects.push({ colour: ctx.fillStyle, ...r }); } };
    const canvas = document.createElement('canvas');
    canvas.width = 120; canvas.height = 100;
    vi.spyOn(canvas, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D);
    const layout = { leaves: [], boxes: [], diagrams: [], marks: [], changes, maxChangeHeight: 500, markers: [], headings: [],
      scrollHeight: 100_000, columnWidth: 500, columnLeft: 0, bodyLineHeight: 24, bodyCharPx: 8, maxLeafHeight: 0 } satisfies DocLayout;
    const palette = { removed: 'red', added: 'green', changeAlpha: 0.5, alpha: 1 } as Palette;
    paintRegion(canvas, 0, 100, layout, { x: 0.1, y: 0.001, inset: 10 }, palette, 1);
    const [red, green] = ['red', 'green'].map(colour => rects.find(r => r.colour === colour)!);
    expect(red.h).toBeGreaterThanOrEqual(1);
    expect(green.h).toBeGreaterThanOrEqual(1);
    expect(green.y).toBeGreaterThanOrEqual(red.y + red.h);
  });
});

it('starts a task list after a paragraph on its own line, and saves it byte for byte', () => {
  const body = 'P.\n\n- [ ] a\n- [x] b\n\nE.\n';
  const doc = docFromJSON(parse(body));
  expect(blocks(doc, body, 0).map(block => block.lines)).toEqual([{ from: 1, to: 1 }, { from: 3, to: 4 }, { from: 6, to: 6 }]);
  const map = sourceMap(body, doc);
  expect(composeBody(doc, map).text).toBe(body);
  const edited = docFromJSON(parse(body.replace('P.', 'P more.')));
  const kept = edited.type.create(null, [edited.child(0), doc.child(1), doc.child(2)]);
  expect(composeBody(kept, map).text).toBe(body.replace('P.', 'P more.'));
});

it('keeps old text of a comparison outside the document marks', () => {
  const { dom } = review('<del>a </del><ins>old</ins> x.\n', '<del>a </del><ins>new</ins> x.\n');
  expect(dom.querySelector('.md-change-removed')?.textContent).toBe('old');
  expect(dom.querySelector('.md-change-removed')?.closest('.md-edit')).toBeNull();
  expect(dom.querySelector('.md-change-inserted')?.closest('ins.md-edit')).not.toBeNull();
});
