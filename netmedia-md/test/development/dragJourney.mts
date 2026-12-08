// Exercise actual native grip drags in the webview and check the temporary insertion gap and saved structure.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Locator } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: process.env.MD_CHROMIUM ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
});
try {
  for (const [width, theme] of [[1200, 'light'], [520, 'dark']] as const) {
    const page = await browser.newPage({ viewport: { width, height: 840 } });
    page.setDefaultTimeout(5000);
    await page.goto(pathToFileURL(join(import.meta.dirname, '../../src/webview/dev.html')).href + '?clean&theme=' + theme);
    const prose = page.locator('.ProseMirror');
    await prose.getByRole('heading', { name: 'Q4 Platform Plan' }).waitFor();
    let version = 99;
    const load = async (markdown: string) => {
      await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), { type: 'update', markdown, version: ++version });
      await prose.getByRole('heading', { name: 'Drag fixture ' + version }).waitFor();
    };
    const fixture = (markdown: string) => load('# Drag fixture ' + (version + 1) + '\n\n' + markdown);
    const label = (name: string) => name === 'Exact code'
      ? prose.locator('pre code').filter({ hasText: name }) : prose.getByText(name, { exact: true });
    const grip = page.getByRole('button', { name: 'Block options' });
    const slot = page.locator('.md-block-drop-slot');
    const list = (selector = ':scope > ul > li > p') => prose.locator(selector);
    const matches = async (nodes: Locator, texts: string[]) => assert.deepEqual(await nodes.allTextContents(), texts);
    async function begin(name: string) {
      await label(name).hover();
      await grip.waitFor();
      const g = (await grip.boundingBox())!;
      await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await page.mouse.down();
      await page.mouse.move(g.x + g.width / 2 + 8, g.y + g.height / 2, { steps: 3 });
    }
    async function aim(name: string, side: 'before' | 'after', visible = true) {
      const box = (await label(name).boundingBox())!;
      const x = box.x + 20, y = box.y + box.height * (side === 'before' ? 0.18 : 0.82);
      await page.mouse.move(x, y, { steps: 12 });
      await page.mouse.move(x + 1, y);
      if (!visible) { await slot.waitFor({ state: 'hidden' }); return; }
      await slot.waitFor();
      assert.ok(await prose.locator('[data-md-drop-offset]').count() >= 1);
      const marker = (await slot.boundingBox())!;
      assert.ok(marker.width > 100 && marker.height >= 8);
      const offset = (await label(name).locator('xpath=ancestor-or-self::*[@data-md-drop-offset][1]').count()) > 0;
      assert.ok(offset, 'The adjacent block visibly shifts away from the insertion point');
    }
    const finish = async () => { await page.mouse.up(); await slot.waitFor({ state: 'hidden' }); };
    const move = async (name: string, target: string, side: 'before' | 'after') => {
      await begin(name); await aim(target, side); await finish();
    };

    await fixture('- First\n- Second\n- Third\n- Fourth');
    await move('First', 'Third', 'after');
    await matches(list(), ['Second', 'Third', 'First', 'Fourth']);
    await page.keyboard.press((process.platform === 'darwin' ? 'Meta' : 'Control') + '+z');
    await matches(list(), ['First', 'Second', 'Third', 'Fourth']);
    await move('Fourth', 'Second', 'before');
    await matches(list(), ['First', 'Fourth', 'Second', 'Third']);
    await begin('First');
    const copy = process.platform === 'darwin' ? 'Alt' : 'Control';
    await page.keyboard.down(copy);
    await aim('Third', 'after');
    await finish();
    await page.keyboard.up(copy);
    await matches(list(), ['First', 'Fourth', 'Second', 'Third', 'First']);

    await fixture('5. Alpha\n6. Beta\n7. Gamma');
    await move('Gamma', 'Alpha', 'before');
    await matches(list(':scope > ol > li > p'), ['Gamma', 'Alpha', 'Beta']);
    assert.equal(await prose.locator(':scope > ol').getAttribute('start'), '5');

    await fixture('- [ ] Pending\n- [x] Done\n- [ ] Next');
    await move('Done', 'Pending', 'before');
    const tasks = prose.locator(':scope > ul[data-type=taskList] > li');
    assert.equal(await tasks.first().locator('input').isChecked(), true);
    assert.equal(await tasks.nth(1).locator('input').isChecked(), false);

    await fixture('- Parent\n  - Inner one\n  - Inner two\n- Sibling\n- Last');
    await move('Inner two', 'Inner one', 'before');
    await matches(list(':scope > ul > li > ul > li > p'), ['Inner two', 'Inner one']);
    await move('Sibling', 'Inner one', 'after');
    await matches(list(':scope > ul > li > ul > li > p'), ['Inner two', 'Inner one', 'Sibling']);
    await move('Sibling', 'Last', 'after');
    await matches(list(), ['Parent', 'Last', 'Sibling']);
    await matches(list(':scope > ul > li > ul > li > p'), ['Inner two', 'Inner one']);

    await fixture('- Solo\n\nBetween\n\n3. Destination\n4. Final');
    await move('Solo', 'Destination', 'after');
    assert.equal(await prose.locator(':scope > ul').count(), 0);
    await matches(list(':scope > ol > li > p'), ['Destination', 'Solo', 'Final']);

    await fixture('One\n\nTwo\n\nThree');
    await move('Three', 'One', 'before');
    await matches(prose.locator(':scope > p').filter({ hasText: /One|Two|Three/ }), ['Three', 'One', 'Two']);
    await begin('Three');
    await aim('Two', 'after');
    await page.keyboard.press('Escape');
    await slot.waitFor({ state: 'hidden' });
    await page.mouse.up();
    await matches(prose.locator(':scope > p').filter({ hasText: /One|Two|Three/ }), ['Three', 'One', 'Two']);

    await fixture('- [x] Checked\n\nDivider\n\n- Target A\n- Target B\n- Target C');
    await begin('Checked');
    await aim('Target B', 'after', false);
    await finish();
    assert.equal(await prose.locator('ul[data-type=taskList] input').isChecked(), true);
    await matches(list(':scope > ul:not([data-type=taskList]) > li > p'), ['Target A', 'Target B', 'Target C']);

    await fixture('Intro\n\n| Step | State |\n|---|---|\n| Ship | Ready |\n\nTail\n\n```text\nExact code\n```');
    await move('Exact code', 'Intro', 'after');
    const codeText = await prose.locator(':scope > pre code').evaluate(el => {
      const clone = el.cloneNode(true) as HTMLElement;
      clone.querySelectorAll('.md-copy, .md-lines').forEach(widget => widget.remove());
      return clone.textContent?.trim();
    });
    assert.equal(codeText, 'Exact code');
    const top = await prose.locator(':scope > *').evaluateAll(nodes => nodes.map(n => n.textContent));
    const code = top.findIndex(text => text?.includes('Exact code'));
    assert.ok(code > 0 && code < top.findIndex(text => text?.includes('Ship')));
    assert.equal(await prose.getByRole('cell', { name: 'Ready' }).count(), 1);

    await fixture(Array.from({ length: 48 }, (_, i) => `- Scrolling row ${i + 1}`).join('\n'));
    await begin('Scrolling row 1');
    const lane = (await prose.boundingBox())!;
    await page.mouse.move(lane.x + 90, 832, { steps: 14 });
    await page.mouse.move(lane.x + 91, 832);
    await page.waitForFunction(() => window.scrollY > 90);
    await page.keyboard.press('Escape');
    await slot.waitFor({ state: 'hidden' });
    await page.mouse.up();
    assert.equal(await list().count(), 48);
    console.log(`Passed grip drags at ${width}px in ${theme}`);
    await page.close();
  }
} finally {
  await browser.close();
}
