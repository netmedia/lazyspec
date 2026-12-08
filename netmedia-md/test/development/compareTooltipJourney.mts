// Repeated real pointer hovers across both compare lanes, including live host refreshes.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Locator, type Page } from 'playwright-core';
import type { HostMessage } from '../../src/protocol.ts';

const url = pathToFileURL(join(import.meta.dirname, '../../src/webview/dev.html')).href;
const send = (page: Page, data: HostMessage) => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);

async function insideViewport(locator: Locator) {
  await locator.waitFor();
  assert.ok(await locator.evaluate(element => {
    const { left, top, right, bottom } = element.getBoundingClientRect();
    return left >= 0 && top >= 0 && right <= document.documentElement.clientWidth && bottom <= document.documentElement.clientHeight;
  }), 'overlay is fully in the viewport');
}

const old = Array.from({ length: 24 }, (_, i) => `Section ${i + 1} uses a historical value in the processing pipeline.\n\n`).join('');
const fresh = old.replaceAll('historical', 'current');
const fixture: Extract<HostMessage, { type: 'compareDocument' }> = {
  type: 'compareDocument', original: old, modified: fresh, originalBase: '', modifiedBase: '',
  syncScroll: true, autoJump: false, canOpenDocument: true,
};
let seed = 417;
const random = (length: number) => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed % length;
};

export async function runCompareTooltipJourney(page: Page, harness = url) {
  await page.setViewportSize({ width: 900, height: 620 });
  await page.goto(harness + '?compare&clean&autoJump=false');
  await page.getByRole('status').getByText(/changes$/).waitFor();
  await send(page, fixture);
  const panes = page.locator('.md-compare-scroll');
  const lanes = page.locator('.md-compare-lane');
  const tooltip = page.locator('.md-compare-tooltip');
  const card = page.getByRole('region', { name: 'Current change' });
  const sync = page.getByRole('checkbox', { name: 'Sync scrolling' });
  await page.waitForFunction(() => document.querySelectorAll('.md-compare-marker').length === 48);
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  for (const enabled of [true, false]) {
    await sync.setChecked(enabled);
    for (let i = 0; i < 20; i++) {
      const side = i % 2;
      const ticks = lanes.nth(side).locator('.md-compare-marker');
      const tick = ticks.nth(random(await ticks.count()));
      await tick.hover();
      await insideViewport(tooltip);
      assert.equal(await tooltip.textContent(), await tick.getAttribute('aria-label'));
      // The pointer can cross the gap and rest on the overlay; delayed scroll events do not close it.
      const otherTop = await panes.nth(1 - side).evaluate(pane => pane.scrollTop);
      await panes.nth(side).evaluate((pane, n) => { pane.scrollTop = n * 42; }, i + 1);
      if (enabled) await page.waitForFunction(() => {
        const [left, right] = document.querySelectorAll('.md-compare-scroll');
        return Math.abs(left.scrollTop - right.scrollTop) <= 1;
      });
      await tooltip.hover();
      await page.waitForTimeout(340);
      await insideViewport(tooltip);
      if (!enabled) assert.equal(await panes.nth(1 - side).evaluate(pane => pane.scrollTop), otherTop);
      await page.mouse.move(100, 16);
      await tooltip.waitFor({ state: 'hidden' });
      await tick.click();
      await insideViewport(card);
      await page.mouse.move(100, 16);
      await panes.nth(side).evaluate(pane => { pane.scrollTop += 50; });
      await page.waitForTimeout(50);
      await insideViewport(card);
      await page.keyboard.press('Escape');
      await card.waitFor({ state: 'hidden' });

      const words = panes.nth(1 - side).locator('mark');
      const word = words.nth(random(await words.count()));
      // Center the mark so the fixed card cannot cover the next target.
      await word.evaluate(element => element.scrollIntoView({ block: 'center' }));
      await page.waitForTimeout(50);
      await word.hover();
      await insideViewport(card);
      await page.mouse.move(100, 16);
      await page.waitForTimeout(340);
      await insideViewport(card);
      if (i % 2) await card.getByRole('button', { name: 'Close' }).click();
      else await page.locator('.md-compare-heading').first().click();
      await card.waitFor({ state: 'hidden' });
      await word.click();
      await insideViewport(card);
      await page.keyboard.press('Escape');
    }
  }

  // Metadata-only refresh is common: the host sends blame after rendering the text.
  const tick = lanes.first().locator('.md-compare-marker').first();
  await tick.hover();
  await insideViewport(tooltip);
  const author = { line: 1, commit: 'abcdef1234567890', author: 'Fixture author', date: '2026-01-01', summary: 'Fixture commit' };
  await send(page, { ...fixture, authors: { added: [author], removed: [author] } });
  await insideViewport(tooltip);
  assert.match(await tooltip.textContent() ?? '', /Fixture author/);
  const updated = { ...fixture, original: old + 'Stable appendix.\n', modified: fresh + 'Stable appendix.\n' };
  await send(page, updated);
  await insideViewport(tooltip);
  await tick.click();
  await insideViewport(card);
  const before = await card.locator('strong').first().textContent();
  await send(page, { ...updated, original: updated.original + '\nAnother line.\n', modified: updated.modified + '\nAnother line.\n' });
  await insideViewport(card);
  assert.equal(await card.locator('strong').first().textContent(), before);
  await send(page, { ...fixture, original: fresh, modified: fresh });
  await card.waitFor({ state: 'hidden' });
  await tooltip.waitFor({ state: 'hidden' });
  assert.doesNotMatch(await page.locator('#log').textContent() ?? '', /"type":"edit"/);
  await sync.check();
}

if (process.argv[1] === import.meta.filename) {
  const browser = await chromium.launch({
    executablePath: process.env.MD_CHROMIUM ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    headless: true,
  });
  try {
    const page = await browser.newPage();
    await runCompareTooltipJourney(page);
    console.log('Passed 40 repeated compare tick/word hover cycles, sync on and off, and live refresh');
  } finally { await browser.close(); }
}
