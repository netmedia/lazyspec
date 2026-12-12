// Croatian proofreading, the inline UX on a real jsdom editor with the croat extension: an explicit proofread shows a
// "checking" tint, then lands as inline review suggestions (struck original + replacement widget + ✓ ✕) in the same finding
// set as live mode, with the review bar; ✓, ⌥↵, ✕ and Accept all; edits made meanwhile are mapped, stale ones refused;
// a live finding opens inline only at the caret. Nothing is written until Accept.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { DecorationSet } from '@tiptap/pm/view';
import { extensions } from '../src/webview/markdown/schema';
import { composeBody, parse, sourceMap, splitFrontmatter } from '../src/webview/markdown/markdown';
import type { CroatReply } from '../src/webview/croat/transport';
import type { CroatEdit } from '../src/protocol';

const calls: { text: string; resolve: (r: CroatReply) => void; cancelled: boolean }[] = [];
vi.mock('../src/webview/croat/transport', () => ({
  proofreadCroatian: (text: string) => {
    let resolve!: (r: CroatReply) => void;
    const reply = new Promise<CroatReply>((r) => { resolve = r; });
    const call = { text, resolve, cancelled: false };
    calls.push(call);
    return { reply, cancel: () => { call.cancelled = true; resolve({ cancelled: true }); } };
  },
  proofreadLive: () => ({ reply: new Promise(() => {}), cancel: () => {} }),
}));

const { runCroat, setCroatStatus } = await import('../src/webview/croat/croat');
const { CroatLive } = await import('../src/webview/croat/live');
const { allFindings, findingAt, ignored, setMeta, stateOf } = await import('../src/webview/croat/store');
const { unitFindings, findingOf } = await import('../src/webview/croat/findings');
const { proofUnits } = await import('../src/webview/croat/units');

// jsdom has no layout: scrolling the caret into view asks a Range for rectangles
Range.prototype.getClientRects = () => ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const editors: Editor[] = [];
const hosts: HTMLElement[] = [];
beforeEach(() => setCroatStatus(true, false));
afterEach(() => { for (const e of editors.splice(0)) e.destroy(); for (const h of hosts.splice(0)) h.remove(); calls.length = 0; ignored.clear(); setCroatStatus(false, false); document.querySelectorAll('.md-toast').forEach((t) => (t.textContent = '')); });

function open(md: string) {
  const element = document.body.appendChild(document.createElement('div'));
  hosts.push(element);
  const ed = new Editor({ element, extensions: [...extensions(), CroatLive], content: '' });
  editors.push(ed);
  const { body } = splitFrontmatter(md);
  ed.chain().setMeta('addToHistory', false).setContent(parse(body), { emitUpdate: false }).run();
  const map = sourceMap(body, ed.state.doc);
  return { ed, save: () => composeBody(ed.state.doc, map).text };
}

/** croat's answer for `text`: the first occurrence of each pair, offsets in UTF-16. */
function answer(text: string, ...pairs: [string, string, string?][]): CroatReply {
  const edits: CroatEdit[] = pairs.map(([a, b, kind = 'correction']) => {
    const i = text.indexOf(a);
    if (i < 0) throw new Error('not in text: ' + a);
    return { start: i, end: i + a.length, original: a, replacement: b, kind, id: `${kind}:${a}:${i}` };
  });
  return { result: { edits: edits.sort((x, y) => x.start - y.start), variants: [] } };
}

/** Document position of the first occurrence of `needle` inside one text node. */
function posOf(ed: Editor, needle: string): number {
  let at = -1;
  ed.state.doc.descendants((n, p) => { if (at < 0 && n.isText && n.text!.includes(needle)) at = p + n.text!.indexOf(needle); return at < 0; });
  if (at < 0) throw new Error('not found: ' + needle);
  return at;
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const bar = () => document.querySelector<HTMLElement>('.md-croat-bar')!;
const widgets = (ed: Editor) => [...ed.view.dom.querySelectorAll<HTMLElement>('.md-croat-w')];
const struck = (ed: Editor) => [...ed.view.dom.querySelectorAll('.md-croat-sug')].map((e) => e.textContent);
const toastText = () => document.querySelector('.md-toast')?.textContent ?? '';
const SRC = 'Šta radiš? Nemogu doći  sutra.\n\nPišem na hrvatskim jeziku.\n';
const PAIRS: [string, string, string?][] = [['Šta', 'Što', 'serbian'], ['Nemogu', 'Ne mogu'], ['  ', ' '], ['hrvatskim', 'hrvatskom']];

/** Proofread the whole page and answer with PAIRS. */
async function review(ed: Editor) {
  runCroat(ed, 'page');
  await flush();
  calls[0].resolve(answer(calls[0].text, ...PAIRS));
  await flush();
}

describe('explicit proofread → inline review', () => {
  it('tints the range while checking (typing goes on), then shows every suggestion inline with the review bar; nothing written', async () => {
    const { ed, save } = open(SRC);
    runCroat(ed, 'page');
    expect(calls).toHaveLength(1);
    expect(ed.view.dom.querySelectorAll('.md-croat-checking').length).toBeGreaterThan(0);
    expect(document.querySelector('.md-croat, .md-croat-tip')).toBeNull(); // no popup
    calls[0].resolve(answer(calls[0].text, ...PAIRS));
    await flush();
    expect(ed.view.dom.querySelector('.md-croat-checking')).toBeNull();
    expect(struck(ed)).toEqual(['Šta', 'Nemogu', '  ', 'hrvatskim']);
    expect(widgets(ed).map((w) => w.querySelector('ins')?.textContent)).toEqual(['Što', 'Ne mogu', '␣', 'hrvatskom']);
    expect(widgets(ed)[0].querySelector('.md-croat-ok')!.getAttribute('aria-label')).toBe('Accept: Šta → Što');
    expect(widgets(ed)[0].classList.contains('md-croat-variant')).toBe(true);
    expect(widgets(ed)[1].classList.contains('md-croat-fix')).toBe(true);
    expect(bar().hidden).toBe(false);
    expect(bar().getAttribute('role')).toBe('region');
    expect(bar().querySelector('[aria-live]')!.textContent).toBe('4 suggestions');
    expect(save()).toBe(SRC);
  });

  it('maps the answer through edits made while croat ran; a finding whose text changed is dropped', async () => {
    const { ed } = open(SRC);
    runCroat(ed, 'page');
    ed.view.dispatch(ed.state.tr.insertText('Dobro. ', 1)); // before everything
    ed.view.dispatch(ed.state.tr.insertText('X', posOf(ed, 'hrvatskim') + 3)); // inside "hrvatskim"
    calls[0].resolve(answer(calls[0].text, ...PAIRS));
    await flush();
    expect(struck(ed)).toEqual(['Šta', 'Nemogu', '  ']);
  });

  it('✓ accepts one (one undo step), ✕ dismisses one (writes nothing), the count follows; Accept all applies the rest at once', async () => {
    const { ed, save } = open(SRC);
    await review(ed);
    widgets(ed)[1].querySelector<HTMLElement>('.md-croat-ok')!.click();
    expect(save()).toBe(SRC.replace('Nemogu', 'Ne mogu'));
    expect(bar().querySelector('[aria-live]')!.textContent).toBe('3 suggestions');
    ed.commands.undo();
    expect(save()).toBe(SRC);
    ed.commands.redo();
    widgets(ed)[0].querySelector<HTMLElement>('.md-croat-no')!.click(); // dismiss Šta
    expect(save()).toBe(SRC.replace('Nemogu', 'Ne mogu'));
    expect(struck(ed)).toEqual(['  ', 'hrvatskim']);
    bar().querySelector<HTMLElement>('.md-croat-all')!.click();
    expect(save()).toBe('Šta radiš? Ne mogu doći sutra.\n\nPišem na hrvatskom jeziku.\n');
    expect(bar().hidden).toBe(true);
    expect(toastText()).toBe('2 suggestions accepted');
    ed.commands.undo(); // Accept all is one step
    expect(save()).toBe(SRC.replace('Nemogu', 'Ne mogu'));
  });

  it('a dismissed suggestion stays hidden in the next proofread of the same text', async () => {
    const { ed } = open(SRC);
    await review(ed);
    widgets(ed)[0].querySelector<HTMLElement>('.md-croat-no')!.click();
    calls.length = 0;
    await review(ed);
    expect(struck(ed)).toEqual(['Nemogu', '  ', 'hrvatskim']);
  });

  it('refuses a stale suggestion: nothing applied when its text no longer matches', async () => {
    const { ed, save } = open(SRC);
    await review(ed);
    const d = allFindings(ed.state, true)[1];
    // change one letter under it (same length), then force the old decoration back: a finding whose text is stale
    const { set } = stateOf(ed.state);
    ed.view.dispatch(ed.state.tr.insertText('Ž', d.from + 1, d.from + 2));
    expect(allFindings(ed.state, true)).toHaveLength(3); // mapping already drops it
    setMeta(ed.view, { set });
    const before = save();
    ed.view.dom.querySelectorAll<HTMLElement>('.md-croat-ok')[1].click();
    expect(save()).toBe(before);
    expect(toastText()).toBe('The text changed. Nothing applied.');
  });

  it('⌥↵ accepts and ⌥⌫ dismisses the suggestion at the caret; handled keys never reach VS Code', async () => {
    const { ed, save } = open(SRC);
    await review(ed);
    const seen: string[] = [];
    const outer = (e: KeyboardEvent) => seen.push(e.key);
    document.body.addEventListener('keydown', outer);
    const key = (k: string, alt = true) => { const e = new KeyboardEvent('keydown', { key: k, altKey: alt, bubbles: true, cancelable: true }); ed.view.dom.dispatchEvent(e); return e; };
    const [sta, nemogu] = allFindings(ed.state, true);
    ed.commands.setTextSelection(nemogu.from + 1);
    expect(findingAt(ed.state)).toBeTruthy();
    const e1 = key('Enter');
    expect(e1.defaultPrevented).toBe(true);
    expect(save()).toBe(SRC.replace('Nemogu', 'Ne mogu'));
    ed.commands.setTextSelection(sta.from);
    expect(key('Backspace').defaultPrevented).toBe(true);
    expect(struck(ed)).toEqual(['  ', 'hrvatskim']);
    expect(save()).toBe(SRC.replace('Nemogu', 'Ne mogu'));
    ed.commands.setTextSelection(1); // a plain word: ⌥⌫ is the editor's again
    expect(key('Backspace').defaultPrevented).toBe(false);
    expect(seen).toEqual(['Backspace']); // only the unhandled key got past the webview
    document.body.removeEventListener('keydown', outer);
  });

  it('‹ › move the caret between suggestions (wrapping); × ends the review and clears it with live mode off', async () => {
    const { ed, save } = open(SRC);
    await review(ed);
    const all = allFindings(ed.state, true);
    ed.commands.setTextSelection(1);
    bar().querySelector<HTMLElement>('.md-croat-next')!.click();
    expect(ed.state.selection.from).toBe(all[1].from); // the caret sat on the first one's start
    bar().querySelector<HTMLElement>('.md-croat-prev')!.click();
    expect(ed.state.selection.from).toBe(all[0].from);
    bar().querySelector<HTMLElement>('.md-croat-prev')!.click();
    expect(ed.state.selection.from).toBe(all[3].from);
    bar().querySelector<HTMLElement>('.md-croat-end')!.click();
    expect(allFindings(ed.state)).toHaveLength(0);
    expect(bar().hidden).toBe(true);
    expect(save()).toBe(SRC);
  });

  it('no suggestions and errors are toasts', async () => {
    const { ed } = open(SRC);
    runCroat(ed, 'page');
    calls[0].resolve({ result: { edits: [], variants: [] } });
    await flush();
    expect(toastText()).toBe('No suggestions: looks like standard Croatian');
    runCroat(ed, 'page');
    calls[1].resolve({ error: 'croat is not installed.' });
    await flush();
    expect(toastText()).toBe('croat is not installed.');
    expect(ed.view.dom.querySelector('.md-croat-checking')).toBeNull();
  });
});

describe('live findings inline', () => {
  it('stay underlines; the one at the caret opens inline (struck + replacement + ✓ ✕) and only that one', () => {
    const { ed, save } = open(SRC);
    const u = proofUnits(ed.state.doc)[0];
    const decos = unitFindings(ed.state.doc, u, answer(u.text, ['Šta', 'Što', 'serbian'], ['Nemogu', 'Ne mogu']).result!, new Set());
    setMeta(ed.view, { set: DecorationSet.create(ed.state.doc, [...decos]) });
    expect(ed.view.dom.querySelectorAll('.md-croat-mark').length).toBe(2);
    expect(widgets(ed)).toHaveLength(0);
    ed.commands.setTextSelection(decos[1].from + 2);
    expect(widgets(ed).map((w) => w.querySelector('ins')?.textContent)).toEqual(['Ne mogu']);
    expect(struck(ed)).toEqual(['Nemogu']);
    expect(document.querySelector('.md-croat-bar')!.hasAttribute('hidden')).toBe(true); // no review
    widgets(ed)[0].querySelector<HTMLElement>('.md-croat-ok')!.click();
    expect(save()).toBe(SRC.replace('Nemogu', 'Ne mogu'));
    expect(allFindings(ed.state).map((d) => findingOf(d)!.original)).toEqual(['Šta']);
  });
});
