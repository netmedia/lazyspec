// Live Croatian proofreading, webview side, on a real jsdom editor: which blocks are proofread (and which are skipped),
// changed-block detection by text hash, visible-first batching, the debounce / serialize / cancel queue (fake timers),
// UTF-16 offsets → document positions, decorations mapped through edits, and Apply only while the text is unchanged.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { DecorationSet } from '@tiptap/pm/view';
import { extensions } from '../src/webview/markdown/schema';
import { composeBody, parse, sourceMap, splitFrontmatter } from '../src/webview/markdown/markdown';
import { isStale, nextBatch, pendingChecks, proofUnits, textHash } from '../src/webview/croat/units';
import type { ProofUnit } from '../src/webview/croat/units';
import { applyFinding, findingOf, kindClass, mapFindings, unitFindings } from '../src/webview/croat/findings';
import { BATCH_ITEMS, LIVE_DELAY, LiveQueue } from '../src/webview/croat/queue';
import type { CroatLiveReply } from '../src/webview/croat/transport';
import type { CroatEdit, CroatLiveItem, CroatResult } from '../src/protocol';

const editors: Editor[] = [];
afterEach(() => { for (const e of editors.splice(0)) e.destroy(); });

function open(md: string) {
  const ed = new Editor({ element: document.createElement('div'), extensions: extensions(), content: '' });
  editors.push(ed);
  const { body } = splitFrontmatter(md);
  ed.chain().setMeta('addToHistory', false).setContent(parse(body), { emitUpdate: false }).run();
  const map = sourceMap(body, ed.state.doc);
  return { ed, save: () => composeBody(ed.state.doc, map).text };
}

const unit = (ed: Editor, needle: string) => {
  const u = proofUnits(ed.state.doc).find((x) => x.text.includes(needle));
  if (!u) throw new Error('no unit ' + needle);
  return u;
};

/** What croat would answer: every occurrence of each pair, offsets in the unit's own text (UTF-16). */
function result(text: string, ...pairs: [string, string, string?][]): CroatResult {
  const edits: CroatEdit[] = [];
  for (const [a, b, kind = 'correction'] of pairs) for (let i = text.indexOf(a); i >= 0; i = text.indexOf(a, i + Math.max(1, a.length))) edits.push({ start: i, end: i + a.length, original: a, replacement: b, kind, id: `${a}@${i}` });
  return { edits: edits.sort((x, y) => x.start - y.start), variants: [] };
}

const ALL = [
  '---', 'title: Nemogu u svojstvima', '---',
  '# Naslov tačno', '', 'Odlomak Nemogu doći.', '', '- stavka tačno', '- druga', '', '> citat Nemogu', '',
  '| glava | kolona |', '|---|---|', '| ćelija tačno | ostalo |', '',
  '```', 'Nemogu u kodu', '```', '', '```mermaid', 'graph TD; Nemogu-->B', '```', '',
  '<div>Nemogu u HTML-u</div>', '', '$$', 'Nemogu u matematici', '$$', '',
  'Inline `Nemogu` kod i tekst.', '',
].join('\n');

describe('proof units', () => {
  it('takes paragraphs, headings, list items, quotes and table cells; skips code, mermaid, raw HTML, math and frontmatter', () => {
    const { ed } = open(ALL);
    expect(proofUnits(ed.state.doc).map((u) => u.text)).toEqual([
      'Naslov tačno', 'Odlomak Nemogu doći.', 'stavka tačno', 'druga', 'citat Nemogu', 'glava', 'kolona', 'ćelija tačno', 'ostalo',
      'Inline kod kod i tekst.', // inline code becomes a neutral placeholder, never proofread
    ]);
  });

  it('skips blocks without words (empty, only code)', () => {
    const { ed } = open('Tekst.\n\n`samo kod`\n\n\n');
    expect(proofUnits(ed.state.doc).map((u) => u.text)).toEqual(['Tekst.']);
  });

  it('a changed block is the only one pending once the others are cached; identical texts are sent once', () => {
    const { ed } = open('Prvi isti.\n\nDrugi blok.\n\nPrvi isti.\n');
    const before = proofUnits(ed.state.doc);
    expect(pendingChecks(before, () => false).map((i) => i.text)).toEqual(['Prvi isti.', 'Drugi blok.']);
    const cache = new Set(before.map((u) => u.hash));
    ed.commands.insertContentAt(unit(ed, 'Drugi').pos + 1 + 'Drugi'.length, ' izmijenjeni');
    const after = proofUnits(ed.state.doc);
    expect(after[0]).toMatchObject({ hash: before[0].hash, node: before[0].node }); // unchanged node: memoized
    expect(pendingChecks(after, (h) => cache.has(h)).map((i) => i.text)).toEqual(['Drugi izmijenjeni blok.']);
  });

  it('visible blocks go first, then document order', () => {
    const { ed } = open('Jedan.\n\nDva.\n\nTri.\n\nČetiri.\n');
    const units = proofUnits(ed.state.doc);
    const three = unit(ed, 'Tri');
    expect(pendingChecks(units, () => false, { from: three.pos + 1, to: three.pos + 2 }).map((i) => i.text)).toEqual(['Tri.', 'Jedan.', 'Dva.', 'Četiri.']);
  });

  it('batches respect the item and byte limits (the first item always goes) and consume the queue', () => {
    const q: CroatLiveItem[] = [{ id: 'a', text: 'x'.repeat(10) }, { id: 'b', text: 'č'.repeat(10) }, { id: 'c', text: 'y' }];
    expect(nextBatch([...q], 2, 1000).map((i) => i.id)).toEqual(['a', 'b']);
    expect(nextBatch([...q], 10, 25).map((i) => i.id)).toEqual(['a']); // 10 + 20 UTF-8 bytes > 25
    expect(nextBatch([...q], 10, 1).map((i) => i.id)).toEqual(['a']);
    const left = [...q];
    nextBatch(left, 2, 1000);
    expect(left.map((i) => i.id)).toEqual(['c']);
  });

  it('hashes by content; a batch is stale only when none of its blocks is still there', () => {
    expect(textHash('abc')).toBe(textHash('abc'));
    expect(textHash('abc')).not.toBe(textHash('abd'));
    const units = [{ hash: 'h1' }, { hash: 'h2' }] as ProofUnit[];
    expect(isStale(['h1', 'gone'], units)).toBe(false);
    expect(isStale(['gone'], units)).toBe(true);
  });
});

describe('live queue (debounce, serialize, cancel)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  const fakeUnits = (...hashes: string[]) => hashes.map((h, i) => ({ pos: i, node: { nodeSize: 1 }, text: 'tekst ' + h, hash: h })) as unknown as ProofUnit[];
  function setup(initial: ProofUnit[]) {
    let units = initial;
    const sent: { items: CroatLiveItem[]; answer: (r: CroatLiveReply) => void; cancel: ReturnType<typeof vi.fn> }[] = [];
    const deps = {
      units: vi.fn(() => units),
      visible: () => undefined,
      render: vi.fn(),
      idle: (fn: () => void) => { setTimeout(fn, 0); },
      send: (items: CroatLiveItem[]) => {
        let answer!: (r: CroatLiveReply) => void;
        const reply = new Promise<CroatLiveReply>((r) => { answer = r; });
        const cancel = vi.fn(() => answer({ cancelled: true }));
        sent.push({ items, answer, cancel });
        return { reply, cancel };
      },
    };
    const q = new LiveQueue(deps);
    const ok = (s: (typeof sent)[number]) => s.answer({ results: s.items.map((i) => ({ id: i.id, result: { edits: [], variants: [] } })) });
    return { q, deps, sent, ok, setUnits: (u: ProofUnit[]) => { units = u; } };
  }

  it('debounces: a burst of changes makes one pass, LIVE_DELAY after the last one', async () => {
    const { q, deps, sent } = setup(fakeUnits('a'));
    q.touch(); await vi.advanceTimersByTimeAsync(300);
    q.touch(); await vi.advanceTimersByTimeAsync(300);
    q.touch(); await vi.advanceTimersByTimeAsync(LIVE_DELAY - 1);
    expect(deps.units).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(deps.units).toHaveBeenCalledTimes(1);
    expect(sent).toHaveLength(1);
  });

  it('serializes: the next batch is sent only after the previous answer, and cached blocks are never resent', async () => {
    const hashes = Array.from({ length: BATCH_ITEMS + 5 }, (_, i) => 'h' + i);
    const { q, sent, ok, deps } = setup(fakeUnits(...hashes));
    q.pass();
    expect(sent).toHaveLength(1);
    expect(sent[0].items).toHaveLength(BATCH_ITEMS);
    q.pass(); // another pass while busy: still one request in flight
    expect(sent).toHaveLength(1);
    ok(sent[0]);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(2);
    expect(sent[1].items.map((i) => i.id)).toEqual(hashes.slice(BATCH_ITEMS));
    ok(sent[1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.render).toHaveBeenCalled();
    q.pass();
    expect(sent).toHaveLength(2);
    expect(q.cache.size).toBe(hashes.length);
  });

  it('cancels the request in flight when its block changed again; its late answer is ignored', async () => {
    const { q, sent, ok, setUnits } = setup(fakeUnits('old'));
    q.pass();
    setUnits(fakeUnits('new'));
    q.touch(); await vi.advanceTimersByTimeAsync(LIVE_DELAY);
    expect(sent[0].cancel).toHaveBeenCalled();
    expect(sent[1].items.map((i) => i.id)).toEqual(['new']);
    ok(sent[1]);
    await vi.advanceTimersByTimeAsync(0);
    expect(q.cache.has('old')).toBe(false);
    expect(q.cache.has('new')).toBe(true);
  });

  it('keeps the request in flight while one of its blocks is still there', async () => {
    const { q, sent, setUnits } = setup(fakeUnits('a', 'b'));
    q.pass();
    setUnits(fakeUnits('a', 'b2'));
    q.pass();
    expect(sent[0].cancel).not.toHaveBeenCalled();
    expect(sent).toHaveLength(1);
  });

  it('an error stops the pump until the next change (no retry loop); unanswered blocks are not asked again', async () => {
    const { q, sent } = setup(fakeUnits('a', 'b'));
    q.pass();
    sent[0].answer({ error: 'croat stopped.' });
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent).toHaveLength(1);
    q.touch(); await vi.advanceTimersByTimeAsync(LIVE_DELAY);
    expect(sent).toHaveLength(2);
    sent[1].answer({ results: [{ id: 'a', result: { edits: [], variants: [] } }] }); // b unanswered
    await vi.advanceTimersByTimeAsync(0);
    q.pass();
    expect(sent).toHaveLength(2);
    expect(q.cache.has('b')).toBe(true);
  });

  it('stop cancels and stays quiet; resume checks again', async () => {
    const { q, sent } = setup(fakeUnits('a'));
    q.pass();
    q.stop();
    expect(sent[0].cancel).toHaveBeenCalled();
    q.touch(); await vi.advanceTimersByTimeAsync(LIVE_DELAY * 2);
    expect(sent).toHaveLength(1);
    q.resume(); await vi.advanceTimersByTimeAsync(0);
    expect(sent).toHaveLength(2);
  });
});

describe('findings (decorations)', () => {
  const SRC = 'Prvi odlomak ostaje.\n\nJa 😀 sam **tačno** rekao Nemogu doći.\n\nZadnji odlomak.\n';

  it('maps UTF-16 offsets (emoji = 2 units) across marks to the exact document text, one colour per kind', () => {
    const { ed } = open(SRC);
    const u = unit(ed, 'tačno');
    expect(u.text).toBe('Ja 😀 sam tačno rekao Nemogu doći.');
    const decos = unitFindings(ed.state.doc, u, result(u.text, ['tačno', 'točno', 'serbian'], ['Nemogu', 'Ne mogu']), new Set());
    expect(decos.map((d) => ed.state.doc.textBetween(d.from, d.to))).toEqual(['tačno', 'Nemogu']);
    expect(decos.map((d) => kindClass(findingOf(d)!.kind))).toEqual(['variant', 'fix']);
  });

  it('skips ignored findings, findings on code placeholders, and shows offset-bearing variants without an Apply', () => {
    const { ed } = open('Reci `Nemogu` hleb tačno.\n');
    const u = unit(ed, 'hleb');
    const r = result(u.text, ['kod', 'x'], ['tačno', 'točno']);
    r.variants = [{ word: 'hleb', kind: 'serbian', suggestion: 'kruh', start: u.text.indexOf('hleb'), end: u.text.indexOf('hleb') + 4 }];
    const all = unitFindings(ed.state.doc, u, r, new Set());
    expect(all.map((d) => findingOf(d)!.original)).toEqual(['tačno', 'hleb']);
    const variant = all[1];
    expect(applyFinding(ed.state, variant)).toBeNull();
    expect(unitFindings(ed.state.doc, u, r, new Set([findingOf(all[0])!.id])).map((d) => findingOf(d)!.original)).toEqual(['hleb']);
  });

  it('an insertion underlines its neighbour and inserts at the right point', () => {
    const { ed, save } = open('Doći ću sutra ali ne danas.\n');
    const u = unit(ed, 'Doći');
    const at = u.text.indexOf(' ali');
    const [d] = unitFindings(ed.state.doc, u, { edits: [{ start: at, end: at, original: '', replacement: ',', kind: 'correction' }], variants: [] }, new Set());
    expect(ed.state.doc.textBetween(d.from, d.to)).toBe('a');
    ed.view.dispatch(applyFinding(ed.state, d)!);
    expect(save()).toBe('Doći ću sutra, ali ne danas.\n');
  });

  it('decorations map through edits: shift with text before, drop when their text changes or is deleted', () => {
    const { ed } = open(SRC);
    const u = unit(ed, 'tačno');
    let set = DecorationSet.create(ed.state.doc, unitFindings(ed.state.doc, u, result(u.text, ['tačno', 'točno'], ['Nemogu', 'Ne mogu']), new Set()));
    const step = (tr: ReturnType<typeof ed.state.tr.insertText>) => { set = mapFindings(set, tr); ed.view.dispatch(tr); };
    const texts = () => set.find().map((d) => ed.state.doc.textBetween(d.from, d.to)).sort();

    step(ed.state.tr.insertText('Sada ', u.pos + 1)); // before both, same block
    expect(texts()).toEqual(['Nemogu', 'tačno']);
    step(ed.state.tr.insertText('Novo ', 1)); // another block
    expect(texts()).toEqual(['Nemogu', 'tačno']);
    const t = set.find().find((d) => findingOf(d)!.original === 'tačno')!;
    step(ed.state.tr.insertText('X', t.from + 2)); // typing inside "tačno"
    expect(texts()).toEqual(['Nemogu']);
    const n = set.find()[0];
    step(ed.state.tr.delete(n.from, n.to));
    expect(set.find()).toHaveLength(0);
  });

  it('applies only while the underlined text is unchanged: one transaction, one undo, only that block rewritten', () => {
    const { ed, save } = open(SRC);
    const u = unit(ed, 'tačno');
    const [t, n] = unitFindings(ed.state.doc, u, result(u.text, ['tačno', 'točno'], ['Nemogu', 'Ne mogu']), new Set());
    ed.view.dispatch(ed.state.tr.insertText('Ž', n.from + 1, n.from + 2)); // "Nemogu" → "NŽmogu"
    expect(applyFinding(ed.state, n)).toBeNull();
    ed.commands.undo();
    ed.view.dispatch(applyFinding(ed.state, t)!);
    expect(save()).toBe(SRC.replace('**tačno**', '**točno**'));
    ed.commands.undo();
    expect(save()).toBe(SRC);
  });
});
