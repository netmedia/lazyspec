// Run after npm run build in the VM. Exercises controls in the standalone Word View webview.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Locator, type Page } from 'playwright-core';
import { DEFAULT_SETTINGS } from '../../src/protocol.ts';
import { runCompareJourney } from './compareJourney.mts';
import { runTopRowJourney } from './topRowJourney.mts';

const url = pathToFileURL(join(import.meta.dirname, '../../src/webview/dev.html'));
const chrome = process.env.MD_CHROMIUM ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const evidence = process.env.MD_EVIDENCE;
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const focused = (locator: Locator) => locator.evaluate((el) => document.activeElement === el);
const snapshot = async (page: Page, name: string) => {
  if (!evidence) return;
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, name + '.png') });
};
const host = (page: Page, data: object) => page.evaluate((data) => window.dispatchEvent(new MessageEvent('message', { data })), data);

const browser = await chromium.launch({ executablePath: chrome, headless: true });
try {
  await runTopRowJourney(browser, url.href, evidence);
  const writing = await browser.newPage();
  try {
    await writing.goto(`${url.href}?clean&wishlist&theme=light`);
    const prose = writing.locator('.ProseMirror');
    await prose.getByRole('heading', { name: 'Q4 Platform Plan' }).waitFor();
    const readingSample = 'A readable document leaves enough room for a sentence to develop and makes it easy to find the start of the next line. ';
    await host(writing, { type: 'update', version: 199, markdown: readingSample.repeat(6).trim() });
    const paragraph = prose.locator('p').first();
    const sizes = [];
    for (const [pageWidth, textSize] of [['normal', 17], ['normal', 24], ['narrow', 24]] as const) {
      await host(writing, { type: 'settings', settings: { ...DEFAULT_SETTINGS, pageWidth, textSize } });
      sizes.push(await paragraph.evaluate(async (p) => {
        await document.fonts.ready;
        const text = p.firstChild!;
        const range = document.createRange();
        const lines = new Map<number, number>();
        for (let i = 0; i < text.textContent!.length; i++) {
          range.setStart(text, i);
          range.setEnd(text, i + 1);
          const top = range.getBoundingClientRect().top;
          lines.set(top, (lines.get(top) ?? 0) + 1);
        }
        const complete = [...lines.values()].slice(0, -1);
        return { width: p.getBoundingClientRect().width, mean: complete.reduce((sum, length) => sum + length, 0) / complete.length };
      }));
    }
    const [regular, enlarged, narrow] = sizes;
    assert.ok(regular.mean >= 60 && regular.mean <= 72, JSON.stringify(sizes));
    assert.ok(Math.abs(regular.mean - enlarged.mean) <= 2, JSON.stringify(sizes));
    assert.ok(narrow.width < enlarged.width && narrow.mean >= 45 && narrow.mean <= 60, JSON.stringify(sizes));
    console.log(`Passed reading widths: Standard ${regular.mean.toFixed(1)} to ${enlarged.mean.toFixed(1)} characters at 17–24 px, Narrow ${narrow.mean.toFixed(1)} at 24 px`);
    await host(writing, { type: 'settings', settings: DEFAULT_SETTINGS });
    const paper = () => writing.locator('body').evaluate((body) => getComputedStyle(body).backgroundColor);
    await writing.evaluate(() => document.getElementById('theme')!.click());
    assert.equal(await paper(), 'rgb(30, 30, 30)', 'open document follows theme changes');
    await host(writing, { type: 'settings', settings: { ...DEFAULT_SETTINGS, colors: 'github' } });
    assert.equal(await paper(), 'rgb(13, 17, 23)', 'explicit GitHub palette');
    await writing.evaluate(() => document.getElementById('theme')!.click());
    await host(writing, { type: 'update', version: 200, markdown: 'First paragraph.\n\nSecond paragraph.\n' });
    const first = prose.getByText('First paragraph.', { exact: true });
    const second = prose.getByText('Second paragraph.', { exact: true });
    const settings = writing.getByRole('button', { name: 'View settings' });
    const option = writing.getByRole('menuitemcheckbox', { name: 'Paragraph Focus' });
    const active = prose.locator('.md-focus-paragraph');
    const fill = (element: Locator) => element.evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(await active.textContent(), 'First paragraph.');
    await first.click();
    assert.equal(await active.textContent(), 'First paragraph.');
    assert.notEqual(await fill(first), await fill(second));
    await second.click();
    assert.equal(await active.textContent(), 'Second paragraph.');
    await writing.keyboard.press('Shift+ArrowLeft');
    await active.waitFor({ state: 'detached' });
    assert.equal(await fill(first), await fill(second));
    await writing.keyboard.press('ArrowRight');
    await active.waitFor();
    await writing.evaluate(() => document.body.classList.add('vscode-high-contrast'));
    assert.notEqual(await fill(first), await fill(second));
    assert.equal(await active.evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
    await settings.click();
    assert.equal(await option.getAttribute('aria-checked'), 'true');
    await option.click();
    assert.equal(await active.count(), 0);
    assert.doesNotMatch(await writing.locator('#log').textContent() ?? '', /"type":"edit"/);
    console.log('Passed live theme switching, GitHub palette and Paragraph Focus');
  } finally {
    await writing.close();
  }
  for (const [width, theme] of [[1120, 'dark'], [550, 'light']] as const) {
    const page = await browser.newPage({ viewport: { width, height: 720 } });
    try {
      await page.goto(`${url.href}?clean&theme=${theme}`);
      const prose = page.locator('.ProseMirror');
      await prose.getByRole('heading', { name: 'Q4 Platform Plan' }).waitFor();
      await host(page, { type: 'update', version: 200, markdown: [
        '### Expected reduction', '', '| Type of work | Now | After |', '|---|---|---|',
        '| Reference / ID checks | 2.2 h | 0.2 h |', '| Spec inspection | 1.6 h | 0.65 h |', '', 'After the table.',
      ].join('\n') });
      const cell = prose.getByRole('cell', { name: 'Spec inspection' });
      await cell.waitFor();
      assert.equal(await page.locator('.md-tbl-ui button').count(), 0);
      const plus = page.getByRole('button', { name: 'Add a block here' });
      const grip = page.getByRole('button', { name: 'Block options' });
      await prose.getByRole('heading', { name: 'Expected reduction' }).hover();
      await grip.waitFor();
      assert.equal(await plus.isVisible(), false);
      if (width > 800) {
        const rect = (await prose.locator('table').boundingBox())!;
        await page.mouse.move(rect.x - 45, rect.y + 14);
        await grip.waitFor();
        assert.equal(await plus.isVisible(), false);
      }
      await cell.hover();
      const tableControls = page.locator('.md-tbl-ui');
      const row = tableControls.getByRole('button', { name: 'Row 2 actions' });
      await row.waitFor();
      await grip.waitFor({ state: 'hidden' });
      assert.equal(await plus.isVisible(), false);
      assert.equal(await tableControls.locator('.md-tbl-grip').count(), 2);
      await tableControls.getByRole('button', { name: 'Column 1 actions' }).waitFor();
      await snapshot(page, `table-controls-${theme}`);
      await row.click();
      await page.getByRole('menu', { name: 'Row 2' }).waitFor();
      await page.keyboard.press('Escape');
      await cell.click();
      await page.keyboard.press('Shift+F10');
      const menu = page.getByRole('menu', { name: 'Table actions' });
      await menu.getByRole('menuitem', { name: 'Block options…' }).click();
      const block = page.getByRole('menu', { name: 'Block options' });
      await block.getByRole('menuitem', { name: 'Insert block below' }).waitFor();
      await block.getByRole('menuitem', { name: 'Move up' }).waitFor();
      await page.keyboard.press('Escape');
      await cell.hover();
      await tableControls.getByRole('button', { name: 'Add column' }).click();
      await prose.getByRole('row').first().getByRole('columnheader').nth(3).waitFor();
      await cell.hover();
      await tableControls.getByRole('button', { name: 'Add row' }).click();
      await prose.getByRole('row').nth(3).waitFor();
      await page.keyboard.press(`${mod}+z`);
      await prose.getByRole('row').nth(3).waitFor({ state: 'detached' });
      const paragraph = prose.getByText('After the table.', { exact: true });
      await paragraph.click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      const empty = prose.locator(':scope > p').last();
      assert.equal(await empty.textContent(), '');
      await empty.hover();
      await plus.waitFor();
      assert.equal(await grip.isVisible(), false);
      await plus.click();
      await page.locator('.md-slash').waitFor();
      assert.equal(await empty.textContent(), '', 'Opening the insert menu leaves the paragraph empty');
      await page.keyboard.press('Escape');
      await page.locator('.md-slash').waitFor({ state: 'detached' });
      assert.equal(await empty.textContent(), '', 'Canceling the insert menu leaves the paragraph empty');
      assert.equal(await prose.locator(':scope > p').count(), 2, 'Insert uses the existing empty paragraph');
      console.log(`Passed table controls and block actions at ${width}px in ${theme}`);
    } finally {
      await page.close();
    }
  }
  const page = await browser.newPage({ viewport: { width: 900, height: 820 } });
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.setDefaultTimeout(5000);
  await page.goto(url.href + '?clean&theme=light');
  const prose = page.locator('.ProseMirror');
  await prose.getByRole('heading', { name: 'Q4 Platform Plan' }).waitFor();

  const toggle = page.getByRole('button', { name: 'Outline', exact: true });
  await toggle.focus();
  await page.keyboard.press('Enter');
  const outline = page.getByRole('navigation', { name: 'Outline' });
  const headings = outline.locator('.md-outline-list').getByRole('button');
  await page.keyboard.press('End');
  assert.ok(await focused(headings.last()));
  await page.keyboard.press('ArrowUp');
  assert.ok(await focused(headings.nth(await headings.count() - 2)));
  await page.keyboard.press('Home');
  assert.ok(await focused(headings.first()));
  await snapshot(page, 'outline-keyboard');
  await page.keyboard.press('Escape');
  assert.ok(await focused(toggle));

  // Use the icon and label hit targets for true pointer-toggle coverage.
  await toggle.locator('svg').click();
  await outline.waitFor();
  await toggle.locator('.md-outline-label').click();
  await outline.waitFor({ state: 'hidden' });

  await page.getByRole('button', { name: /^Properties/ }).click();
  const tags = page.getByRole('textbox', { name: 'Add tag to tags' });
  await tags.press('Backspace');
  assert.equal(await page.getByRole('button', { name: 'Remove tag q4' }).count(), 0);
  assert.ok(await focused(tags));
  await page.getByRole('button', { name: 'Delete property tags' }).click();
  assert.ok(await focused(page.locator('[data-key="owner"] [data-part="key"]')));

  await prose.focus();
  await prose.getByRole('link', { name: 'roadmap', exact: true }).click();
  await page.mouse.move(1, 1);
  await page.keyboard.press('Alt+F10');
  const card = page.getByRole('dialog', { name: 'Link', exact: true });
  const open = card.getByRole('button', { name: 'Open', exact: true });
  await open.waitFor();
  assert.ok(await focused(open));
  await page.keyboard.press('Escape');
  await card.waitFor({ state: 'hidden' });
  assert.ok(await focused(prose));

  const footnote = prose.locator('.md-fnref:not(.md-fnref-mark)').first();
  await footnote.click();
  await page.mouse.move(1, 1);
  await page.keyboard.press('ArrowLeft');
  const tooltip = page.getByRole('tooltip');
  await tooltip.filter({ hasText: 'Numbers are estimates as of October 1.' }).waitFor();
  await page.keyboard.press('Escape');
  await tooltip.waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => document.getSelection()?.isCollapsed), true);

  await host(page, { type: 'update', version: 100, markdown:
    ['- [ ] Verify task', '', '<details>', '<summary>More</summary>', '', 'Extra detail.', '', '</details>', '',
      '```sh', 'echo hello', '```', '', 'Nemogu doći.'].join('\n') });
  await prose.getByText('Verify task', { exact: true }).waitFor();
  const task = prose.getByRole('checkbox').first();
  await task.check();
  assert.ok(await task.isChecked());
  await prose.getByRole('button', { name: 'Expand', exact: true }).press('Enter');
  await prose.getByText('Extra detail.', { exact: true }).waitFor();
  await prose.getByRole('button', { name: /copy code/i }).press('Enter');
  assert.match(await page.locator('#log').textContent() ?? '', /"type":"copyText"/);

  const imageUrl = 'https://word-view.test/fixture.svg';
  await page.route(imageUrl, (route) => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="90" height="64"><rect width="90" height="64" fill="#326ba3"/></svg>',
  }));
  await host(page, { type: 'update', version: 200, markdown: `<img src="${imageUrl}" alt="Sample image" width="90">\n` });
  const picture = prose.getByRole('img', { name: 'Sample image' });
  await picture.click();
  await page.keyboard.press('Enter');
  const alt = page.getByRole('textbox', { name: /Alt text/ });
  await alt.fill('Uncommitted alt text');
  await alt.press('Escape');
  assert.equal(await alt.inputValue(), 'Sample image');
  await page.waitForFunction(() => document.activeElement === document.querySelector('.ProseMirror'));
  await picture.click();
  const handle = prose.locator('.md-img-resize');
  await handle.waitFor({ state: 'visible' });
  const bounds = await handle.boundingBox();
  assert.ok(bounds);
  const x = bounds.x + bounds.width / 2, y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 48, y);
  assert.ok((await picture.boundingBox())!.width > 90);
  await handle.evaluate((el) => el.dispatchEvent(new PointerEvent('lostpointercapture')));
  await page.mouse.up();
  assert.equal((await picture.boundingBox())?.width, 90);

  await runCompareJourney(page, url.href, snapshot);
  assert.deepEqual(errors, []);

  const outlinePage = await browser.newPage({ viewport: { width: 1450, height: 430 } });
  try {
    await outlinePage.goto(url.href + '?clean&theme=dark');
    await outlinePage.locator('.ProseMirror h1').first().waitFor();
    const sections = Array.from({ length: 14 }, (_, index) => `## Section ${index + 1}\n\n` +
      Array.from({ length: index === 13 ? 1 : 12 }, (_, line) => `Paragraph ${line + 1}.`).join('\n\n'));
    await host(outlinePage, { type: 'update', version: 300, markdown: sections.join('\n\n') });
    const panel = outlinePage.getByRole('navigation', { name: 'Outline', exact: true });
    const opener = outlinePage.getByRole('button', { name: 'Outline', exact: true });
    await opener.waitFor();
    await panel.waitFor({ state: 'hidden' });
    const editor = outlinePage.locator('.ProseMirror');
    const editorBox = await editor.boundingBox();
    await opener.click();
    await panel.waitFor();
    assert.deepEqual(await editor.boundingBox(), editorBox, 'Opening the outline keeps the reading layout in place');
    await outlinePage.mouse.click(10, 120);
    await panel.waitFor({ state: 'hidden' });
    await opener.click();
    const current = panel.locator('[aria-current="location"]');
    const at = (n: number) => outlinePage.waitForFunction(
      n => document.querySelector('.md-outline [aria-current="location"]')?.textContent === `Section ${n}`, n);
    await at(1);
    await panel.hover();
    await outlinePage.mouse.wheel(0, 150);
    await outlinePage.waitForFunction(() => (document.getElementById('md-outline')?.scrollTop ?? 0) > 0);
    assert.ok(await panel.isVisible(), 'Scrolling the outline keeps it open');
    await outlinePage.locator('.ProseMirror h2').nth(8).evaluate(el => el.scrollIntoView({ block: 'start' }));
    await at(9);
    await panel.waitFor({ state: 'hidden' });
    await opener.click();
    const inView = await current.evaluate(el => {
      const row = el.getBoundingClientRect(), panel = el.closest('nav')!.getBoundingClientRect();
      return row.bottom <= panel.bottom + 1 && row.top >= panel.top - 1;
    });
    assert.ok(inView, 'The active row is visible in the scrolling Outline');
    await outlinePage.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await at(14);
    await panel.waitFor({ state: 'hidden' });
    await opener.click();
    await snapshot(outlinePage, 'outline-current-section');
    await outlinePage.setViewportSize({ width: 800, height: 430 });
    await panel.waitFor({ state: 'hidden' });
    await opener.click();
    await at(14);
    await panel.getByRole('button', { name: 'Section 4', exact: true }).click();
    await panel.waitFor({ state: 'hidden' });
    await at(4);
    await outlinePage.setViewportSize({ width: 1450, height: 430 });
    await panel.waitFor({ state: 'hidden' });
    await opener.click();
    await at(4);
    await panel.locator('[aria-current="location"]').focus();
    await host(outlinePage, { type: 'update', version: 301, markdown: [
      '# Before', '', '<details>', '<summary>Details section</summary>', '', '## Hidden heading', '', 'Body text.', '', '</details>', '', '# After',
    ].join('\n') });
    const hiddenHeading = outlinePage.locator('.md-details-content h2').filter({ hasText: 'Hidden heading' });
    await hiddenHeading.waitFor({ state: 'hidden' });
    await panel.getByRole('button', { name: 'Hidden heading', exact: true }).click();
    await hiddenHeading.waitFor();
    await panel.waitFor({ state: 'hidden' });
    await opener.press('Enter');
    const close = panel.getByRole('button', { name: 'Hide outline', exact: true });
    await close.focus();
    await host(outlinePage, { type: 'update', version: 302, markdown: '# Only one heading\n' });
    await panel.waitFor({ state: 'hidden' });
    await outlinePage.waitForFunction(() => document.activeElement?.classList.contains('ProseMirror'));
  } finally {
    await outlinePage.close();
  }
  for (const [width, theme] of [[1050, 'dark'], [340, 'light']] as const) {
    const page = await browser.newPage({ viewport: { width, height: 650 } });
    try {
      await page.goto(`${url.href}?clean&theme=${theme}&wishlist`);
      await page.locator('.ProseMirror h1').first().waitFor();
      const trigger = page.getByRole('button', { name: 'Wishlist', exact: true });
      assert.equal(await trigger.count(), 0, 'Wishlist is hidden until the host opts in');
      await host(page, { type: 'wishlist', enabled: true });
      await host(page, { type: 'openWishlist' });
      const menu = page.getByRole('menu', { name: 'Wishlist' });
      await menu.waitFor();
      await host(page, { type: 'openWishlist' });
      assert.ok(await focused(menu), 'Palette command focuses an already-open wishlist');
      const item = { id: 'keyboard.md', title: 'Improve table keyboard navigation', status: 'approved', created: '2026-11-29T10:00:00.000Z' };
      await host(page, { type: 'wishlist', enabled: true, snapshot: { items: [item], folderExists: true } });
      const wish = menu.getByRole('menuitem', { name: /Improve table keyboard navigation/ });
      await wish.getByText(/Approved/).waitFor();
      assert.equal(await wish.locator('s').count(), 0);
      await page.keyboard.press('End');
      const selected = await wish.getAttribute('id');
      assert.equal(await menu.getAttribute('aria-activedescendant'), selected);
      await host(page, { type: 'wishlist', enabled: true, snapshot: { items: [{ ...item, status: 'completed' }], folderExists: true } });
      await wish.locator('s').waitFor();
      assert.equal(await menu.getAttribute('aria-activedescendant'), selected);
      await snapshot(page, `wishlist-${theme}`);
      const rect = await menu.boundingBox();
      const anchor = await trigger.boundingBox();
      assert.ok(rect && anchor && rect.x >= 0 && rect.x + rect.width <= width && rect.y + rect.height < anchor.y);
      await page.keyboard.press('Escape');
      await menu.waitFor({ state: 'hidden' });
      assert.ok(await focused(trigger));
      await trigger.press('Enter');
      await page.keyboard.press('Enter');
      assert.match(await page.locator('#log').textContent() ?? '', /"type":"addWish"/);
      await trigger.click();
      await trigger.click();
      await menu.waitFor({ state: 'hidden' });
      await trigger.click();
      await page.keyboard.press('End');
      await page.keyboard.press('Enter');
      assert.match(await page.locator('#log').textContent() ?? '', /"type":"openWish","id":"keyboard.md"/);
      assert.doesNotMatch(await page.locator('#log').textContent() ?? '', /"type":"edit"/);
      await trigger.click();
      await page.emulateMedia({ media: 'print' });
      await menu.waitFor({ state: 'hidden' });
      await trigger.waitFor({ state: 'hidden' });
      await page.emulateMedia({ media: 'screen' });
      await host(page, { type: 'wishlist', enabled: false });
      await trigger.waitFor({ state: 'hidden' });
      await menu.waitFor({ state: 'hidden' });
    } finally {
      await page.close();
    }
  }
  console.log('Passed: wishlist, outline, properties, link actions, footnotes, tasks, collapsible sections, code copy, image cancellation, and comparison');
} finally {
  await browser.close();
}
