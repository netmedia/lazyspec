// Comparison regression journey: navigation, theme, layout, card and view switch.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Page } from 'playwright-core';
import { DEFAULT_SETTINGS, PAGE_WIDTH_PRESETS } from '../../src/protocol.ts';
import { runBoardScenario } from './compareBoardJourney.mts';

const host = (page: Page, data: object) => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);

export async function runCompareJourney(page: Page, url: string, snapshot: (page: Page, name: string) => Promise<void>) {
  await page.goto(url + '?compare&clean&theme=dark');
  const next = page.getByRole('button', { name: 'Next change', exact: true });
  const previous = page.getByRole('button', { name: 'Previous change', exact: true });
  const sync = page.getByRole('checkbox', { name: 'Sync scrolling' });
  await page.waitForFunction(() => document.querySelectorAll('.md-compare-button:enabled').length === 3);
  for (const pageWidth of PAGE_WIDTH_PRESETS) {
    await host(page, { type: 'settings', settings: { ...DEFAULT_SETTINGS, pageWidth } });
    assert.ok(await page.locator('#editor').evaluate((root) =>
      root.clientWidth === document.documentElement.clientWidth && getComputedStyle(root).maxWidth === 'none'));
  }
  await page.getByRole('button', { name: 'View settings', exact: true }).click();
  await page.getByRole('menu', { name: 'Page width' })
    .getByRole('menuitemradio', { name: 'Standard', exact: true }).click();
  assert.match(await page.locator('#log').textContent() ?? '', /"type":"setPageWidth","width":"normal"/);
  assert.equal(await page.locator('#editor').evaluate((root) => getComputedStyle(root).maxWidth), 'none');
  await page.getByRole('status').getByText(/Change 1 of/).waitFor();
  const current = page.locator('.md-compare-current');
  assert.equal(await current.count(), 2);
  const [upBox, downBox] = await Promise.all([previous.boundingBox(), next.boundingBox()]);
  assert.ok(upBox && downBox && upBox.y === downBox.y && downBox.x - upBox.x < 40);
  assert.notEqual(await previous.locator('svg').evaluate((icon) => getComputedStyle(icon).stroke), 'none');
  await snapshot(page, 'comparison-current-change');
  await next.press('Enter');
  await page.getByRole('status').getByText(/Change 2 of/).waitFor();
  await previous.click();
  await page.getByRole('status').getByText(/Change 1 of/).waitFor();
  const overview = page.getByRole('group', { name: 'Change overview' });
  assert.ok(await overview.getByRole('button', { name: /^Added/ }).count());
  assert.ok(await overview.getByRole('button', { name: /^Changed/ }).count());
  const deletion = overview.getByRole('button', { name: /^Removed/ }).last();
  await deletion.click();
  const card = page.getByRole('region', { name: 'Current change' });
  await card.waitFor();
  assert.equal(await card.getByRole('button', { name: 'Restore' }).count(), 0);
  await card.getByRole('button', { name: 'Copy old text' }).click();
  assert.match(await page.locator('#log').textContent() ?? '', /"type":"copyText"/);
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'detached' });
  assert.equal(await deletion.getAttribute('aria-current'), 'true');
  await page.getByRole('status').getByText(/Removed/).waitFor({ state: 'attached' });
  await page.waitForFunction(() => {
    const panes = [...document.querySelectorAll('.md-compare-scroll')];
    return panes.every((pane) => pane.scrollTop > 0) && Math.abs(panes[0].scrollTop - panes[1].scrollTop) < 2;
  });
  const removedWord = page.locator('mark.md-compare-word-deleted').first();
  const addedWord = page.locator('mark.md-compare-word-added').first();
  assert.equal(await removedWord.textContent(), 'three');
  assert.equal(await addedWord.textContent(), 'four');
  for (const theme of ['dark', 'light', 'high-contrast', 'high-contrast-light']) {
    await page.evaluate((theme) => {
      const mode = theme === 'dark' || theme === 'high-contrast' ? 'dark' : 'light';
      if (document.documentElement.dataset.theme !== mode) document.getElementById('theme')?.click();
      document.body.className = `vscode-${theme}`;
    }, theme);
    assert.ok(await removedWord.evaluate((mark) => getComputedStyle(mark).color === getComputedStyle(mark.parentElement!).color));
    assert.equal(await removedWord.evaluate((mark) => getComputedStyle(mark).textDecorationLine), 'line-through');
    assert.equal(await addedWord.evaluate((mark) => getComputedStyle(mark).textDecorationLine), 'underline');
    if (theme.startsWith('high-contrast')) {
      assert.equal(await addedWord.evaluate((mark) => getComputedStyle(mark).outlineStyle), 'solid');
    }
  }
  await sync.uncheck();
  assert.equal(await sync.isChecked(), false);
  await page.getByRole('button', { name: 'Open Source Diff' }).press('Enter');
  assert.match(await page.locator('#log').textContent() ?? '', /"type":"compareSource"/);
  await page.getByRole('button', { name: 'In document' }).click();
  assert.match(await page.locator('#log').textContent() ?? '', /"type":"compareOpenDocument"/);
  
  await page.goto(url + '?compare&clean&theme=dark&autoJump=false');
  await page.getByRole('status').getByText(/^\d+ changes$/).waitFor();
  assert.equal(await current.count(), 0);
  assert.deepEqual(await page.locator('.md-compare-scroll').evaluateAll((panes) => panes.map((pane) => pane.scrollTop)), [0, 0]);
  await next.click();
  await page.getByRole('status').getByText(/Change 1 of/).waitFor();
  await page.keyboard.press('Alt+F5');
  await page.getByRole('status').getByText(/Change 2 of/).waitFor();

  const tableSample = await readFile(join(import.meta.dirname, '../fixtures/36-table-layout.md'), 'utf8');
  await page.setViewportSize({ width: 1400, height: 820 });
  await host(page, {
    type: 'compareDocument', original: tableSample, modified: tableSample.replace('Reservations', 'Bookings'),
    originalBase: '', modifiedBase: '', canOpenDocument: true, syncScroll: true, autoJump: false,
  });
  await page.getByRole('cell', { name: 'Bookings' }).waitFor();
  assert.equal(await page.locator('.md-compare-scroll li .tableWrapper > table').count(), 2);
  for (const table of await page.getByRole('table').all()) {
    assert.ok(await table.evaluate((element) => {
      const lastCell = element.querySelector('tr > :last-child')!;
      return getComputedStyle(element).display === 'table'
        && Math.abs(element.getBoundingClientRect().right - lastCell.getBoundingClientRect().right) <= 2;
    }), 'the final cell meets the table border');
  }
  await page.setViewportSize({ width: 580, height: 820 });
  assert.ok(await page.locator('.md-compare-scroll').evaluateAll((panes) => panes.every((pane) =>
    pane.scrollWidth === pane.clientWidth && [...pane.querySelectorAll('.tableWrapper')].some((table) => table.scrollWidth > table.clientWidth),
  )), 'wide tables scroll inside each comparison pane');

  await page.setViewportSize({ width: 900, height: 820 });
  await page.goto(url + '?clean&theme=light');
  await page.locator('.ProseMirror h1').first().waitFor();
  await host(page, { type: 'update', version: 400, markdown: tableSample });
  const track = page.getByRole('cell', { name: 'B – Web', exact: true });
  assert.equal(await track.evaluate((cell) => {
    const text = cell.querySelector('p')!.firstChild!;
    const range = document.createRange();
    range.setStart(text, text.textContent!.indexOf('Web'));
    range.setEnd(text, text.textContent!.length);
    return range.getClientRects().length;
  }), 1, 'a long code path leaves enough room for whole words in the neighboring cell');
  assert.ok(await track.evaluate((cell) => {
    const wrapper = cell.closest('.tableWrapper')!;
    const code = cell.parentElement!.querySelector('code')!;
    return wrapper.scrollWidth === wrapper.clientWidth && code.getClientRects().length > 1;
  }), 'the code path wraps inside the normal reading column');
  

  await runBoardScenario(page, url, snapshot);
}
