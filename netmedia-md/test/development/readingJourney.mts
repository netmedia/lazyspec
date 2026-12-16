// Browser coverage for Reading Mode and return-to-place behavior in the shipped webview.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { DEFAULT_SETTINGS, type HostMessage, type ReadingPosition, type WebviewMessage } from '../../src/protocol.ts';

const browser = await chromium.launch({
  executablePath: process.env.MD_CHROMIUM ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
const source = [
  '---\ntitle: Reading fixture\n---\n\n# Introduction',
  'Starting paragraph.',
  'Second paragraph.',
  '- [x] Completed task',
  ...Array.from({ length: 20 }, (_, i) => `Introduction paragraph ${i}.`),
  '## Main argument',
  'Resume this paragraph.',
  'Then read [the appendix](#appendix) to check the reference.',
  ...Array.from({ length: 20 }, (_, i) => `Argument paragraph ${i}.`),
  '## Appendix',
  'Unique reference result.',
  ...Array.from({ length: 20 }, (_, i) => `Appendix paragraph ${i}.`),
].join('\n\n') + '\n';
const fixture = pathToFileURL(join(import.meta.dirname, '../../src/webview/dev.html')).href;

try {
  for (const [theme, width] of [['light', 500], ['dark', 1300], ['Kimbie Dark', 920]] as const) {
    const page = await browser.newPage({ viewport: { width, height: 720 }, reducedMotion: 'reduce' });
    const errors: Error[] = [];
    page.on('pageerror', error => errors.push(error));
    await page.addInitScript(() => {
      const observed: WebviewMessage[] = [];
      Object.assign(window, { observed });
      Object.defineProperty(window, 'acquireVsCodeApi', {
        get: () => () => ({ postMessage: (message: WebviewMessage) => { observed.push(message); } }),
        set: () => {},
      });
    });
    const send = (data: HostMessage) => page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
    const read = () => page.evaluate(() => (window as unknown as { observed: WebviewMessage[] }).observed);
    const scrollY = () => page.evaluate(() => window.scrollY);
    const waitForScroll = async (top: number) => {
      try {
        await page.waitForFunction(y => Math.abs(window.scrollY - y) < 3, top, { timeout: 2000 });
      } catch {
        assert.fail(`Expected scroll at ${top}, got ${await scrollY()}`);
      }
    };
    const position = async (block: number) => {
      const handle = await page.waitForFunction(index => {
        const { observed } = window as unknown as { observed: WebviewMessage[] };
        const latest = [...observed].reverse().find(message => message.type === 'readingPosition')?.position;
        return latest?.block === index ? latest : undefined;
      }, block);
      return handle.jsonValue() as Promise<ReadingPosition>;
    };
    const nearTop = (text: string, top = 0) => page.getByText(text, { exact: true })
      .evaluate((node, y) => window.scrollBy({ top: node.getBoundingClientRect().top - y, behavior: 'instant' }), top);
    await page.goto(fixture + '?clean&edit&theme=' + (theme === 'light' ? 'light' : 'dark'));
    if (theme === 'Kimbie Dark') {
      await page.evaluate(() => {
        document.documentElement.style.setProperty('--vscode-editor-background', '#221a0f');
        document.documentElement.style.setProperty('--vscode-editor-foreground', '#d3af86');
        document.documentElement.style.setProperty('--vscode-focusBorder', '#a57a4c');
      });
      await send({ type: 'settings', settings: DEFAULT_SETTINGS });
    }
    await send({ type: 'update', version: 1, markdown: source });
    await page.getByRole('heading', { name: 'Introduction' }).waitFor();
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const editor = page.locator('.tiptap');
    const settings = page.getByRole('button', { name: 'View settings', exact: true });
    const highlight = editor.locator('.md-focus-paragraph');
    const waitForHighlight = (text: string) => page.waitForFunction(
      value => document.querySelector('.md-focus-paragraph')?.textContent === value, text,
    );
    assert.equal(await editor.getAttribute('contenteditable'), 'true');
    await waitForHighlight('Starting paragraph.');
    await nearTop('Introduction paragraph 3.', 56);
    await waitForHighlight('Introduction paragraph 3.');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await waitForHighlight('Starting paragraph.');

    const menu = page.getByRole('menu', { name: 'Page width' });
    assert.equal(await settings.textContent(), '');
    assert.equal(await settings.getAttribute('title'), 'View settings');
    const icon = (await settings.boundingBox())!;
    const column = (await editor.boundingBox())!;
    assert.ok(icon.width >= 28 && icon.width <= 32 && icon.width === icon.height);
    assert.ok(icon.x + icon.width <= column.x);
    await settings.hover();
    await menu.waitFor();
    await menu.hover();
    await page.waitForTimeout(350);
    assert.ok(await menu.isVisible());
    await page.mouse.move(width - 2, 2);
    await menu.waitFor({ state: 'hidden' });
    await settings.hover();
    await menu.waitFor();
    await page.keyboard.press('Escape');
    await menu.waitFor({ state: 'hidden' });
    await settings.press('Space');
    await menu.waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await settings.evaluate(el => el === document.activeElement), true);
    await settings.click();
    await page.getByRole('menuitemcheckbox', { name: 'Reading Mode' }).click();
    assert.equal(await editor.getAttribute('contenteditable'), 'false');
    assert.ok(await page.getByRole('checkbox').isEnabled());
    assert.ok(!await page.getByRole('button', { name: /Properties/ }).isVisible());
    await waitForHighlight('Starting paragraph.');
    const style = await highlight.evaluate(p => {
      const { outlineStyle, backgroundColor } = getComputedStyle(p);
      const context = document.createElement('canvas').getContext('2d');
      if (!context) throw new Error('Canvas 2D context is unavailable');
      const sample = (paint: string) => {
        context.fillStyle = paint;
        context.fillRect(0, 0, 1, 1);
        return [...context.getImageData(0, 0, 1, 1).data];
      };
      const page = sample(getComputedStyle(document.body).backgroundColor);
      const highlight = sample(backgroundColor);
      const difference = highlight.slice(0, 3).reduce((total, channel, i) => total + Math.abs(channel - page[i]), 0);
      return { outlineStyle, difference };
    });
    assert.equal(style.outlineStyle, 'none');
    assert.ok(style.difference >= 70, 'paragraph fill should be visibly distinct from the page');
    await page.keyboard.press('ArrowDown');
    await waitForHighlight('Second paragraph.');
    await page.keyboard.type('UnwantedEdit');
    assert.ok(!(await editor.innerText()).includes('UnwantedEdit'));
    await page.keyboard.press('ArrowUp');
    await waitForHighlight('Starting paragraph.');

    await nearTop('Introduction paragraph 3.', 56);
    await waitForHighlight('Introduction paragraph 3.');
    await nearTop('Introduction paragraph 2.', 56);
    await waitForHighlight('Introduction paragraph 2.');

    await nearTop('Resume this paragraph.', 8);
    const original = await scrollY();
    const blockIndex = await editor.locator(':scope > *').evaluateAll(
      blocks => blocks.findIndex(block => block.textContent === 'Resume this paragraph.'),
    );
    const resume = await position(blockIndex);
    await page.keyboard.press('ControlOrMeta+f');
    await page.getByRole('searchbox').fill('Unique reference result');
    assert.ok((await scrollY()) > original + 300);
    await page.keyboard.press('Escape');
    await settings.click();
    await page.getByRole('menuitem', { name: 'Back to reading position' }).click();
    await waitForScroll(original);

    await page.getByRole('button', { name: 'Outline', exact: true }).click();
    await page.getByRole('button', { name: 'Appendix', exact: true }).click();
    assert.ok((await scrollY()) > original + 300);
    await page.keyboard.press('ControlOrMeta+Alt+b');
    await waitForScroll(original);

    await page.getByRole('link', { name: 'the appendix' }).click();
    assert.ok((await scrollY()) > original + 300);
    await send({ type: 'pageAction', action: 'backToReadingPosition' });
    await waitForScroll(original);
    await settings.click();
    await page.getByRole('menuitemcheckbox', { name: 'Paragraph Focus' }).click();
    assert.equal(await highlight.count(), 0);
    await page.keyboard.press('ControlOrMeta+Alt+r');
    assert.equal(await editor.getAttribute('contenteditable'), 'true');
    assert.ok(Math.abs((await page.getByText('Resume this paragraph.', { exact: true })
      .evaluate(p => p.getBoundingClientRect().top)) - 8) < 3);
    assert.equal(await highlight.count(), 0);
    await page.keyboard.press('ControlOrMeta+Alt+r');
    assert.equal(await highlight.count(), 0, 'the reader remembers the opt-out for this tab');
    assert.ok(!(await read()).some(message => message.type === 'edit'), 'reading and navigation leave Markdown untouched');

    await page.reload();
    const updated = source.replace('## Main argument', 'New text before the argument.\n\nAnother paragraph.\n\n## Main argument');
    await send({ type: 'update', version: 2, markdown: updated, readingPosition: resume });
    await page.waitForFunction(() => {
      const paragraph = [...document.querySelectorAll('p')].find(p => p.textContent === 'Resume this paragraph.');
      return paragraph && Math.abs(paragraph.getBoundingClientRect().top - 8) < 3;
    });
    await send({ type: 'pageAction', action: 'toggleReadingMode' });
    await send({ type: 'update', version: 3, markdown: updated.replace('Completed task', 'Updated task') });
    await page.getByText('Updated task', { exact: true }).waitFor();
    const task = page.getByRole('checkbox');
    assert.ok(await task.isEnabled());
    assert.ok(!(await read()).some(message => message.type === 'edit'), 'host updates in Reading Mode leave Markdown untouched');
    await task.press('Space');
    assert.equal(await editor.getAttribute('contenteditable'), 'true');
    assert.equal(await task.isChecked(), false);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Passed reading, paragraph navigation, return and resume in ${theme} at ${width}px`);
  }
} finally {
  await browser.close();
}
