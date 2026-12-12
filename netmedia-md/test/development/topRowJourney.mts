// Page header geometry, responsive breadcrumb, mouse/keyboard copy and evidence.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import type { Browser } from 'playwright-core';
import { DEFAULT_SETTINGS } from '../../src/protocol.ts';

export async function runTopRowJourney(browser: Browser, url: string, evidence?: string): Promise<void> {
  const page = await browser.newPage({ viewport: { width: 1000, height: 720 } });
  try {
    await page.goto(`${url}?clean&edit&theme=light`);
    const prose = page.locator('.ProseMirror');
    await prose.getByRole('heading', { name: 'Q4 Platform Plan' }).waitFor();
    const send = (data: object) => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), data);
    await send({ type: 'settings', settings: { ...DEFAULT_SETTINGS, pageWidth: 'full' } });
    await send({ type: 'update', version: 200, markdown: '# Proposal\n\n## Why\n\nChanges to charter reservation payments.\n\n## Scope\n\nPayment processing and confirmation.\n' });
    const settings = page.getByRole('button', { name: 'View settings' });
    const outline = page.getByRole('button', { name: 'Outline', exact: true });
    await outline.waitFor();
    const segments = ['openspec', 'changes', 'add-charter-reservation-payment', 'proposal.md'];
    const fullPath = segments.join('/');
    const path = page.getByRole('button', { name: `Copy path: ${fullPath}` });
    const docTop = (await prose.boundingBox())?.y;
    await send({ type: 'docPath', segments, copyable: true });
    await path.waitFor();
    assert.equal(await path.getAttribute('title'), fullPath);
    assert.equal((await prose.boundingBox())?.y, docTop, 'Showing the path does not move the document');
    for (const [width, fit] of [[1000, 'full'], [430, 'short'], [260, 'name'], [1000, 'full']] as const) {
      await page.setViewportSize({ width, height: 720 });
      await page.waitForFunction(fit => document.querySelector<HTMLElement>('.md-pathbar')?.dataset.fit === fit, fit);
      const [left, middle, right, root, filename] = await Promise.all([
        settings.boundingBox(), path.boundingBox(), outline.boundingBox(), page.locator('#editor').boundingBox(),
        path.locator('.md-pathbar-name').boundingBox(),
      ]);
      assert.ok(left && middle && right && root && filename);
      assert.ok(left.x >= root.x && right.x + right.width <= root.x + root.width + 1);
      assert.ok(left.x + left.width <= middle.x && middle.x + middle.width <= right.x);
      assert.equal(left.y + left.height / 2, middle.y + middle.height / 2);
      assert.equal(right.y + right.height / 2, middle.y + middle.height / 2);
      assert.equal(middle.height, 32);
      assert.ok(filename.x + filename.width <= middle.x + middle.width);
      assert.ok(await path.locator('.md-pathbar-name').evaluate(el => el.scrollWidth <= el.clientWidth));
      assert.equal(await path.locator('.md-pathbar-middle').isVisible(), fit === 'full');
      assert.equal(await path.locator('.md-pathbar-short').isVisible(), fit === 'short');
      assert.equal(await path.locator('.md-pathbar-directories').isVisible(), fit !== 'name');
      assert.equal((await prose.boundingBox())?.y, docTop, 'Resizing the path must not move the document');
      if (width === 430 && evidence) {
        await mkdir(evidence, { recursive: true });
        await page.screenshot({ path: join(evidence, 'top-row.png') });
      }
    }
    await send({ type: 'settings', settings: { ...DEFAULT_SETTINGS, pageWidth: 'narrow' } });
    const root = await page.locator('#editor').boundingBox();
    const row = await page.locator('.md-top-row').boundingBox();
    assert.ok(root && row && Math.abs(root.width - row.width) <= 1, 'Header respects the page width preset');
    const style = () => path.evaluate(el => {
      const css = getComputedStyle(el);
      return { outline: css.outlineStyle, border: css.borderWidth, background: css.backgroundColor };
    });
    await path.click();
    assert.deepEqual(await style(), { outline: 'none', border: '0px', background: 'rgba(0, 0, 0, 0)' });
    await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await path.evaluate(el => el.matches(':focus-visible')));
    assert.equal((await style()).outline, 'solid');
    await page.keyboard.press('Enter');
    const log = await page.locator('#log').textContent() ?? '';
    assert.equal(log.match(/"type":"copyPath"/g)?.length, 2);
    assert.doesNotMatch(log, /"type":"edit"/);
    await send({ type: 'docPath', segments: [], copyable: false });
    await path.waitFor({ state: 'hidden' });
    assert.equal((await prose.boundingBox())?.y, docTop);
    console.log('Passed same-row controls, responsive path, tooltip and mouse/keyboard copy');
  } finally {
    await page.close();
  }
}
