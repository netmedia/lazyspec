// Real pointer, keyboard and edit-message coverage for editing with review decorations.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Editor } from '@tiptap/core';
import { chromium, type Page } from 'playwright-core';
import { DEFAULT_SETTINGS, type HostMessage, type WebviewMessage } from '../../src/protocol.ts';

const current = [
  '# Review fixture', 'Plain paragraph stays stable.', 'Change fresh word here.',
  'Keep this block.', 'A newly added paragraph.', 'Another stable block.',
  '- Collect failures\n- Open ticket\n- Close ticket\n- Notify owner',
  '| Setting | Value |\n| --- | --- |\n| Retry | freshCell |',
  '```ts\nconst currentValue = 8;\nconst stable = 10;\n```',
  'End of document.',
].join('\n\n') + '\n';
const base = current.replace('fresh word', 'stale word')
  .replace('A newly added paragraph.\n\n', '')
  .replace('Another stable block.', 'Another stable block.\n\nHistory-only paragraph.\n\n1. History-only first item\n2. History-only second item\n\n## History-only heading')
  .replace('- Open ticket\n- Close ticket\n- Notify owner', '- Notify owner\n- Open ticket\n- Close ticket')
  .replace('freshCell', 'staleCell').replace('currentValue = 8', 'historicalValue = 5');
type Harness = Window & { observed: WebviewMessage[] };
type EditorDOM = HTMLElement & { editor: Editor };
const url = pathToFileURL(join(import.meta.dirname, '../../src/webview/dev.html')).href;
const browser = await chromium.launch({
  executablePath: process.env.MD_CHROMIUM ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});

async function send(page: Page, data: HostMessage) {
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
}

async function edits(page: Page) {
  return page.evaluate(() => (window as unknown as Harness).observed.filter(message => message.type === 'edit'));
}

async function caret(page: Page) {
  return page.evaluate(() => {
    const dom = document.querySelector('.ProseMirror') as EditorDOM;
    const { view } = dom.editor;
    const selection = document.getSelection();
    const node = selection?.anchorNode;
    const element = node instanceof Element ? node : node?.parentElement;
    return {
      focused: document.activeElement === dom,
      editable: dom.isContentEditable && !!element?.closest('.ProseMirror') && !element?.closest('[contenteditable="false"]'),
      collapsed: selection?.isCollapsed && view.state.selection.empty,
      head: view.state.selection.head,
      native: node && selection ? view.posAtDOM(node, selection.anchorOffset) : null,
    };
  });
}

async function assertCaret(page: Page, pos: number) {
  // Native arrow movement is observed asynchronously by ProseMirror.
  await page.waitForFunction(pos => (document.querySelector('.ProseMirror') as EditorDOM).editor.state.selection.head === pos, pos, { timeout: 1000 });
  const actual = await caret(page);
  assert.deepEqual(actual, { focused: true, editable: true, collapsed: true, head: pos, native: pos });
}

// Click a specific character boundary in current text, not a locator's center
// (which could be whitespace, another line, or an old-text widget).
async function textPoint(page: Page, selector: string, text: string, offset: number) {
  return page.locator(selector).evaluateAll((elements, { text, offset }) => {
    for (const element of elements) {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.parentElement?.closest('[contenteditable="false"]')) continue;
        const start = node.textContent?.indexOf(text) ?? -1;
        if (start < 0) continue;
        element.scrollIntoView({ block: 'center' });
        const at = start + offset;
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + 1);
        const rect = range.getBoundingClientRect();
        const dom = element.closest('.ProseMirror') as EditorDOM;
        return { x: rect.left + rect.width * .12, y: rect.top + rect.height / 2, pos: dom.editor.view.posAtDOM(node, at) };
      }
    }
    throw new Error('Missing current text: ' + text);
  }, { text, offset });
}

async function clickText(page: Page, selector: string, text: string, offset: number) {
  const point = await textPoint(page, selector, text, offset);
  await page.mouse.click(point.x, point.y);
  await assertCaret(page, point.pos);
  return point.pos;
}

async function freshPage(theme: string, width: number, markdown = current, original = base) {
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(5000);
  await page.addInitScript(() => {
    const observed: WebviewMessage[] = [];
    Object.assign(window, { observed });
    Object.defineProperty(window, 'acquireVsCodeApi', {
      get: () => () => ({ postMessage: (message: WebviewMessage) => { observed.push(message); } }),
      set: () => {},
    });
  });
  await page.goto(url + '?clean&edit&theme=' + theme);
  await send(page, { type: 'settings', settings: { ...DEFAULT_SETTINGS, blameHoverDelay: 1 } });
  await send(page, { type: 'update', version: 1, markdown });
  await send(page, { type: 'changesState', enabled: true });
  await send(page, { type: 'changesBase', baseId: 1, source: 'head', label: 'HEAD', text: original, sources: [] });
  await page.locator('.md-change-marker').first().waitFor();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  assert.equal((await edits(page)).length, 0);
  return page;
}

async function expectEdit(page: Page, expected: string, pos?: number) {
  await page.waitForFunction(text => (window as unknown as Harness).observed.filter(
    message => message.type === 'edit').at(-1)?.markdown.includes(text), expected).catch(async error => {
      throw new Error('Expected edit containing ' + JSON.stringify(expected) + '; latest: ' + (await edits(page)).at(-1)?.markdown, { cause: error });
    });
  await page.locator('.md-change-marker').first().waitFor();
  const latest = (await edits(page)).at(-1);
  assert.ok(latest && latest.markdown.includes(expected), latest?.markdown);
  assert.doesNotMatch(latest.markdown, /stale word|staleCell|historicalValue|History-only/);
  if (pos !== undefined) await assertCaret(page, pos);
}

async function wordDiffAndRuler() {
  const first = 'Provjeriti izvještaje (opcija "pregledi u backofficeu") i upiti u bazi podataka trebaju biti dostupni svim članovima tima.';
  const second = 'Plan uključuje evidenciju pregleda, **P25** i završnu provjeru računa prije objave. ' + 'Ostatak odlomka ostaje nepromijenjen radi provjere visine markera. '.repeat(6).trim();
  const addition = '), prijava Google i Facebook računom (`add-external-sign-in`, provjera korisnika)';
  const stable = Array.from({ length: 40 }, (_, i) => `Stabilni odlomak ${i + 1}. Ovaj tekst ostaje nepromijenjen radi provjere položaja na ravnalu.`);
  const shared = ['# Pregled promjena', first, second, 'Use **stari** način and unchanged middle with old ending.', ...stable];
  const before = [...shared, 'Remove me.', 'Anchor.', 'Move one.', 'Keep two.', 'Keep three.'].join('\n\n');
  const after = [
    ...shared.slice(0, 4).map(text => text.replace('") i upiti', '"), upiti')
      .replace('**P25**', '**P25**' + addition).replace('**stari**', '**novi**').replace('old ending', 'new ending')),
    ...stable, 'Anchor.', 'Added.', 'Keep two.', 'Keep three.', 'Move one.',
  ].join('\n\n');
  const page = await freshPage('light', 1100, after, before);
  try {
    await send(page, { type: 'settings', settings: { ...DEFAULT_SETTINGS, minimap: false, paragraphFocus: false } });
    await page.locator('.md-focus-paragraph').waitFor({ state: 'detached' });
    const blocks = page.locator('.ProseMirror > p.md-change-block[data-kind="changed"]');
    assert.equal(await blocks.count(), 3);
    assert.deepEqual(await blocks.nth(0).locator('.md-change-removed-word').allTextContents(), [' i']);
    assert.deepEqual(await blocks.nth(0).locator('.md-change-inserted').allTextContents(), [',']);
    assert.equal(await blocks.nth(1).locator('.md-change-removed').count(), 0);
    // Mark boundaries split DOM spans, but the combined highlight must contain only new text.
    assert.equal((await blocks.nth(1).locator('.md-change-inserted').allTextContents()).join(''), addition.replaceAll('`', ''));
    assert.deepEqual(await blocks.nth(2).locator('.md-change-inserted').allTextContents(), ['nov', 'new']);
    assert.deepEqual(await blocks.nth(2).locator('.md-change-removed').allTextContents(), ['star', 'old']);
    await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLElement>('.md-change-marker')).every(marker => marker.style.height));
    const geometry = () => page.evaluate(() => {
      const ruler = document.querySelector<HTMLElement>('.md-change-ruler')!;
      const rail = ruler.getBoundingClientRect();
      const scale = rail.height / Math.max(document.documentElement.scrollHeight, innerHeight);
      const blocks = Array.from(document.querySelectorAll('.ProseMirror > .md-change-block'));
      return Array.from(ruler.querySelectorAll<HTMLElement>('.md-change-marker')).map(marker => {
        const id = Number(marker.dataset.changeId);
        const block = blocks[id - 1];
        const actual = marker.getBoundingClientRect();
        const marks = Array.from(block.querySelectorAll('.md-change-inserted, .md-change-removed'));
        const expectedTop = (Math.min(...(marks.length ? marks : [block]).map(mark => mark.getBoundingClientRect().top)) + scrollY) * scale;
        const style = getComputedStyle(marker);
        const tone = marker.dataset.tone;
        const probe = document.createElement('span');
        probe.style.backgroundColor = `var(--change-${tone?.split('-')[0]})`;
        marker.append(probe);
        const colour = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return { id, tone, solid: tone?.includes('-') ? style.backgroundImage.startsWith('linear-gradient') : style.backgroundImage === 'none' && style.backgroundColor === colour,
          top: actual.top, bottom: actual.bottom, height: actual.height, width: actual.width,
          expectedTop, railWidth: ruler.clientWidth, current: marker.hasAttribute('aria-current'), outline: style.outlineWidth };
      }).sort((a, b) => a.top - b.top);
    });
    const markers = await geometry();
    assert.deepEqual(markers.map(marker => marker.id), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(markers.map(marker => marker.tone), ['removed-added', 'added', 'removed-added', 'removed', 'added', 'moved']);
    const insertion = markers[1];
    assert.ok(Math.abs(insertion.top - insertion.expectedTop) < 3, JSON.stringify(insertion));
    for (const marker of markers) {
      assert.equal(marker.solid, true, JSON.stringify(marker));
      assert.ok(marker.height >= 4);
      assert.equal(marker.width, marker.railWidth - 4);
      assert.ok(marker.railWidth >= 14 && marker.railWidth <= 18);
    }
    for (let i = 1; i < markers.length; i++) {
      assert.ok(markers[i].top >= markers[i - 1].bottom + .9, JSON.stringify(markers));
    }
    await page.locator('.md-change-marker[data-change-id="2"]').hover();
    assert.match(await page.locator('.md-change-marker[data-change-id="2"] .md-change-tooltip').innerText(), /\+\d+ \/ −\d+ characters/);
    const card = page.locator('.md-change-card:not(.md-blame-card)');
    await page.locator('.md-change-marker[data-change-id="2"]').click();
    await card.waitFor();
    await page.waitForFunction(() => parseFloat(document.querySelector<HTMLElement>('.md-change-marker[aria-current="true"]')?.style.height ?? '') >= 8);
    const selected = (await geometry()).find(marker => marker.id === 2);
    assert.ok(selected?.current && selected.height === Math.max(8, insertion.height) && selected.outline === '2px');
    const cardBounds = await card.boundingBox();
    const changeBounds = await blocks.nth(1).boundingBox();
    assert.ok(cardBounds && changeBounds && (cardBounds.x >= changeBounds.x + changeBounds.width || cardBounds.x + cardBounds.width <= changeBounds.x || cardBounds.y >= changeBounds.y + changeBounds.height), 'Card stays in the available margin');
    const shot = process.env.MD_WORD_DIFF_SHOT;
    if (shot) await page.screenshot({ path: shot });
    await card.getByRole('button', { name: 'Close', exact: true }).click();
    await card.waitFor({ state: 'detached' });
    await page.locator('.md-change-marker[data-kind="added"]').click();
    assert.equal(await page.locator('.md-change-marker[aria-current="true"][data-kind="added"]').count(), 1);
    await page.waitForFunction(() => scrollY > 0);
    await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLElement>('.md-change-marker')).every(marker => marker.style.height));
    const moved = await geometry();
    assert.ok(Math.abs(moved.find(marker => marker.id === 2)!.height - insertion.height) < 1);
    assert.equal((await edits(page)).length, 0);
    console.log('Passed minimal Croatian word diff, ordered ruler ticks, geometry and current marker');
  } finally { await page.close(); }
}

async function rulerOrder() {
  const header = '# Ruler order\n\nThe removed text comes before its replacement.\n\n';
  const oldBlock = 'const historicalValue = "old";';
  const newBlock = 'const currentValue = "new";';
  const markdown = (text: string) => header + '```ts\n' + text + '\n```\n\nEnd of document.';
  const page = await freshPage('light', 1100, markdown(newBlock), markdown(oldBlock));
  try {
    await send(page, { type: 'settings', settings: { ...DEFAULT_SETTINGS, minimap: false, paragraphFocus: false } });
    await page.locator('.md-focus-paragraph').waitFor({ state: 'detached' });
    await page.waitForFunction(() => Array.from(document.querySelectorAll<HTMLElement>('.md-change-marker')).every(marker => marker.style.height));
    const removed = await page.locator('.md-change-code-removed').first().boundingBox();
    const inserted = await page.locator('.md-change-inserted').first().boundingBox();
    assert.ok(removed && inserted && removed.y < inserted.y, 'Removed text appears above inserted text');
    const marker = page.locator('.md-change-marker');
    assert.equal(await marker.count(), 1);
    assert.equal(await marker.getAttribute('data-tone'), 'removed-added');
    await marker.click();
    await page.getByRole('button', { name: 'Accept', exact: true }).click();
    const request = await page.evaluate(() => (window as unknown as Harness).observed.filter(message => message.type === 'changesReview').at(-1));
    assert.ok(request?.action === 'accept' && request.baseId === 1 && Array.isArray(request.ranges) && request.ranges.length);
    const shot = process.env.MD_RULER_ORDER_SHOT;
    if (shot) await page.screenshot({ path: shot });
    assert.equal((await edits(page)).length, 0);
    console.log('Passed single replacement marker and Accept request');
  } finally { await page.close(); }
}

async function cardDismissal() {
  const page = await freshPage('light', 1100);
  try {
    const card = page.locator('.md-change-card:not(.md-blame-card)');
    await clickText(page, '.ProseMirror p', 'Plain paragraph', 3);
    assert.equal(await card.count(), 0);
    await page.keyboard.press('Alt+F5');
    await card.waitFor();
    await card.getByRole('button', { name: 'Close', exact: true }).click();
    await card.waitFor({ state: 'detached' });
    await page.keyboard.press('Alt+Shift+F5');
    await card.waitFor();
    assert.equal((await caret(page)).focused, true);
    await page.keyboard.press('Escape');
    await card.waitFor({ state: 'detached' });
    const pos = await clickText(page, '.ProseMirror .md-change-inserted', 'fresh', 2);
    await card.waitFor();
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    assert.equal(await card.count(), 1, 'Caret within change does not dismiss');
    await page.evaluate(() => {
      const dom = document.querySelector('.ProseMirror') as EditorDOM;
      dom.editor.commands.setTextSelection(1);
    });
    await card.waitFor({ state: 'detached' });
    await assertCaret(page, 1);
    await page.keyboard.press('Alt+F5');
    await card.waitFor();
    const plain = await clickText(page, '.ProseMirror p', 'Plain paragraph', 3);
    await card.waitFor({ state: 'detached' });
    await page.keyboard.press('Alt+F5');
    await card.waitFor();
    await page.keyboard.type('XYZ');
    await expectEdit(page, 'PlaXYZin paragraph', plain + 3);
    assert.equal(await card.count(), 0, 'Typing and recompute never reopen the card');
    assert.ok(pos > plain);
    console.log('Passed explicit change navigation and Close, Escape, outside click, and typing dismissal');
  } finally { await page.close(); }
}

try {
  await wordDiffAndRuler();
  await rulerOrder();
  await cardDismissal();
  for (const [theme, width] of [['light', 1100], ['dark', 760]] as const) {
    const page = await freshPage(theme, width);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      for (const [selector, text, offset] of [
        ['.ProseMirror p', 'Plain paragraph', 3],
        ['.ProseMirror .md-change-inserted', 'fresh', 2],
        ['.ProseMirror .md-change-block', 'word here', 2],
        ['.ProseMirror .md-change-block[data-kind="added"]', 'newly added', 3],
        ['.ProseMirror .md-change-block[data-kind="moved"] p', 'Notify owner', 3],
        ['.ProseMirror td .md-change-inserted', 'freshCell', 3],
        ['.ProseMirror pre .md-change-inserted', 'currentValue', 3],
      ] as const) {
        const pos = await clickText(page, selector, text, offset);
        await page.keyboard.type('XYZ');
        await expectEdit(page, text.slice(0, offset) + 'XYZ' + text.slice(offset), pos + 3);
      }
      assert.deepEqual(errors, []);
      console.log(`Passed current-text editing and debounce (${theme}, ${width}px)`);
    } finally { await page.close(); }
  }

  const page = await freshPage('light', 1400);
  try {
    const pos = await clickText(page, '.ProseMirror .md-change-inserted', 'fresh', 2);
    await page.keyboard.type('XYZ');
    await expectEdit(page, 'frXYZesh', pos + 3);
    await page.keyboard.press('Backspace');
    await expectEdit(page, 'frXYesh', pos + 2);
    await page.keyboard.press('Delete');
    await expectEdit(page, 'frXYsh', pos + 2);
    await page.keyboard.press('Enter');
    await expectEdit(page, 'frXY\n\nsh');
    // Separate Enter and paste into distinct ProseMirror history groups.
    await page.waitForTimeout(550);
    await page.locator('.ProseMirror').evaluate(element => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'PASTED');
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    await expectEdit(page, 'PASTEDsh');
    await page.keyboard.press('Meta+z');
    await expectEdit(page, '\n\nsh word here.');
    await page.keyboard.press('Meta+Shift+z');
    await expectEdit(page, 'PASTEDsh');

    // Reopen the fixture so history anchors and arrow movement are predictable.
    await send(page, { type: 'update', version: 2, markdown: current });
    await page.locator('.md-change-marker').first().waitFor();
    const oldWord = page.locator('.ProseMirror .md-change-removed').filter({ hasText: 'stale' }).first();
    await oldWord.click();
    const anchor = (await caret(page)).head;
    await assertCaret(page, anchor);
    await page.keyboard.press('ArrowRight');
    await assertCaret(page, anchor + 1);
    await page.keyboard.press('ArrowLeft');
    await assertCaret(page, anchor);
    await page.keyboard.press('ArrowLeft');
    await assertCaret(page, anchor - 1);
    await oldWord.click();
    await page.keyboard.type('XYZ');
    await expectEdit(page, 'Change XYZfresh word here.', anchor + 3);

    assert.equal(await page.locator('.md-change-deletion button').count(), 0);
    const list = page.locator('.md-change-deletion ol > li');
    assert.deepEqual(await list.allTextContents(), ['History-only first item', 'History-only second item']);
    assert.ok(await list.evaluateAll(items => items.every(item => getComputedStyle(item).textDecorationLine.includes('line-through'))));
    await list.first().scrollIntoViewIfNeeded();
    if (process.env.MD_REMOVED_EXPANDED_SHOT) await page.screenshot({ path: process.env.MD_REMOVED_EXPANDED_SHOT });
    const before = (await edits(page)).length;
    for (const selector of [
      '.md-change-deletion',
      '.md-change-ghost',
      '.md-change-code-removed',
    ]) {
      await page.locator(selector).first().click();
      const selection = await caret(page);
      await assertCaret(page, selection.head);
    }
    assert.equal((await edits(page)).length, before, 'history navigation never edits');
    await page.keyboard.type('XYZ');
    await expectEdit(page, 'XYZconst currentValue');

    // Pointer navigation and a passive hover tooltip must leave focus in the editor.
    await page.locator('.md-change-marker').first().click();
    await page.locator('.md-change-card').waitFor();
    assert.equal((await caret(page)).focused, true, 'Pointer ruler navigation preserves editor focus');
    const cardPos = await clickText(page, '.ProseMirror p', 'Plain paragraph', 3);
    await page.keyboard.type('XYZ');
    await expectEdit(page, 'PlaXYZin paragraph', cardPos + 3);
    const markdown = (await edits(page)).at(-1)!.markdown;
    await send(page, { type: 'blame', source: markdown, lines: markdown.split('\n').map((_, i) => ({
      line: i + 1, commit: 'abcdef1234567890abcdef1234567890abcdef12', author: 'Test Author', date: '2026-01-01', summary: 'Fixture history',
    })) });
    const hover = await textPoint(page, '.ProseMirror p', 'paragraph', 3);
    // Scroll events dismiss blame; wait for scrollIntoView to settle before resting.
    await page.waitForTimeout(100);
    await page.mouse.move(hover.x, hover.y);
    await page.locator('.md-blame-annotation').waitFor();
    await page.locator('.md-blame-annotation').getByRole('button', { name: 'Close', exact: true }).click();
    await page.locator('.md-blame-annotation').waitFor({ state: 'detached' });
    await page.mouse.move(hover.x, hover.y);
    await page.locator('.md-blame-annotation').waitFor();
    await assertCaret(page, cardPos + 3);
    await page.keyboard.type('XYZ');
    await expectEdit(page, 'PlaXYZXYZin paragraph', cardPos + 6);
    console.log('Passed edit keys, history widgets, arrow navigation, change card and blame tooltip');
  } finally { await page.close(); }
} finally {
  await browser.close();
}
