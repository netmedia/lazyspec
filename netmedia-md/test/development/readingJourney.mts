// Browser coverage for Reading Mode and return-to-place behavior in the shipped webview.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Locator, type Page } from 'playwright-core';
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
const fixture = pathToFileURL(process.env.MD_READING_FIXTURE ?? join(import.meta.dirname, '../../src/webview/dev.html')).href;

const send = (page: Page, data: HostMessage) =>
  page.evaluate(message => window.dispatchEvent(new MessageEvent('message', { data: message })), data);
const background = (node: Locator) => node.evaluate(element => getComputedStyle(element).backgroundColor);
const transparent = 'rgba(0, 0, 0, 0)';
const themeColour = (page: Page, variable: string) => page.evaluate(name => {
  const swatch = document.body.appendChild(document.createElement('span'));
  swatch.style.backgroundColor = `var(${name})`;
  const paint = getComputedStyle(swatch).backgroundColor;
  swatch.remove();
  return paint;
}, variable);

async function textPoint(node: Locator, offset: number) {
  return node.evaluate((element, index) => {
    const range = document.createRange();
    range.setStart(element.firstChild!, index);
    range.collapse(true);
    const { x, y, height } = range.getBoundingClientRect();
    return { x, y: y + height / 2 };
  }, offset);
}

/** Reading Mode hides controls but never blocks writing. */
async function checkReadingEdits(page: Page) {
  const editor = page.locator('.tiptap');
  await send(page, { type: 'settings', settings: { ...DEFAULT_SETTINGS, readingMode: true } });
  await send(page, { type: 'update', version: 1, markdown: 'First paragraph.\n\n- [ ] A task\n\nType here now.' });
  const paragraph = editor.locator(':scope > p').last();
  await paragraph.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const here = await textPoint(paragraph, 5);
  await page.mouse.click(here.x, here.y);
  await page.keyboard.type('X');
  assert.equal(await paragraph.textContent(), 'Type Xhere now.', 'typing in Reading Mode starts at the clicked character');
  const task = page.getByRole('checkbox');
  await task.click();
  assert.ok(await task.isChecked(), 'a task can be ticked in Reading Mode');
  assert.ok(await page.evaluate(() => document.body.classList.contains('md-reading')), 'editing does not leave Reading Mode');
}

async function checkGitColours(page: Page) {
  const removed = '| Old heading | Value |\n| --- | --- |\n| Old row | Ordinary |\n| Zebra row | `old_code` |';
  const original = 'Before.\n\n' + removed + '\n\nThe old word.\n\nAfter.\n';
  const head = 'Before.\n\nThe old word.\n\n---\n\nBranch addition.\n\nAfter.\n';
  const current = head.replace('old word', 'new word');
  await send(page, { type: 'update', version: 1, markdown: current });
  await send(page, { type: 'changesState', enabled: true });
  await send(page, { type: 'changesBase', source: 'branch', label: 'main', text: original, head, sources: [] });
  const deletion = page.locator('.md-change-deletion.md-change-branch').filter({ has: page.locator('table') });
  await deletion.waitFor();
  const fill = await background(deletion);
  assert.ok(fill !== transparent && fill === await themeColour(page, '--change-history-fill'), 'Git deletion uses the history tint');
  assert.equal(await background(deletion.getByRole('columnheader').first()), transparent, 'table header lets the Git fill show through');
  assert.equal(await background(deletion.getByRole('cell', { name: 'Zebra row' })), transparent, 'zebra row lets the Git fill show through');
  assert.equal(await background(deletion.locator('code')), transparent, 'deleted inline code lets the Git fill show through');
  assert.equal(await deletion.evaluate(node => getComputedStyle(node).boxShadow), 'none', 'deleted block has no editable branch marker');
  const addition = page.locator('p.md-change-block.md-change-branch');
  assert.notEqual(await addition.evaluate(node => getComputedStyle(node).boxShadow), 'none', 'editable branch block has a side marker');
  assert.equal(await background(addition.locator('.md-change-inserted')), transparent, 'editable branch text has no fill');
  const oldWord = page.locator('.md-change-removed').filter({ hasText: 'old' });
  assert.equal(await background(oldWord), fill, 'working removal of Git text uses the same history tint');
  assert.equal(await oldWord.evaluate(node => getComputedStyle(node).textDecorationColor),
    await themeColour(page, '--change-removed'), 'working removal of Git text keeps the red strike');
  const workingFill = await background(page.locator('.md-change-inserted').filter({ hasText: 'new' }));
  assert.ok(workingFill !== transparent && workingFill === await themeColour(page, '--change-added-text'), 'working addition uses the green fill');
  const rule = page.locator('hr.md-change-block.md-change-branch');
  const mark = await rule.evaluate(node => {
    const style = getComputedStyle(node, '::before');
    return { height: parseFloat(style.height), paint: style.backgroundColor, content: style.content, overflow: getComputedStyle(node).overflow };
  });
  assert.ok(mark.overflow === 'visible' && mark.height >= 12 && mark.paint !== transparent && mark.content === '""', 'added rule has a visible side marker');

  await send(page, { type: 'changesBase', source: 'save', label: 'Last save', text: original, sources: [
    { source: 'save', label: 'Last save', detail: 'Last save' },
    { source: 'staged', label: 'Staged', detail: 'Index' },
  ] });
  await page.getByRole('button', { name: 'Compare with Last save' }).click();
  const saved = await background(page.locator('.md-change-deletion'));
  const swatch = await background(page.locator('.md-source-legend .removed'));
  assert.ok(saved !== fill && saved !== transparent && swatch === saved, 'Last save removal legend matches the red document fill');

  const compareUrl = new URL(page.url());
  compareUrl.searchParams.delete('edit');
  compareUrl.searchParams.set('compare', '');
  await page.goto(compareUrl.href);
  const compare = { type: 'compareDocument', original, modified: current, originalBase: '', modifiedBase: '',
    syncScroll: true, autoJump: false, canOpenDocument: false } as const;
  await send(page, compare);
  const sides = await page.locator('.md-compare-side').all();
  assert.equal(sides.length, 2);
  assert.deepEqual(await Promise.all(sides.map(background)), [transparent, transparent], 'comparison with the working file has no history tint');
  await send(page, { ...compare, gitOnly: true });
  await page.getByText('From Git · read-only', { exact: true }).waitFor();
  assert.deepEqual(await Promise.all(sides.map(background)), [fill, fill], 'both Git-only comparison panes use the history tint');
}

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
    const sendToEditor = (data: HostMessage) => send(page, data);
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
      await sendToEditor({ type: 'settings', settings: DEFAULT_SETTINGS });
    }
    await sendToEditor({ type: 'update', version: 1, markdown: source });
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
    assert.equal(await editor.getAttribute('contenteditable'), 'true');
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
    await sendToEditor({ type: 'pageAction', action: 'backToReadingPosition' });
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
    await sendToEditor({ type: 'update', version: 2, markdown: updated, readingPosition: resume });
    await page.waitForFunction(() => {
      const paragraph = [...document.querySelectorAll('p')].find(p => p.textContent === 'Resume this paragraph.');
      return paragraph && Math.abs(paragraph.getBoundingClientRect().top - 8) < 3;
    });
    await sendToEditor({ type: 'pageAction', action: 'toggleReadingMode' });
    await sendToEditor({ type: 'update', version: 3, markdown: updated.replace('Completed task', 'Updated task') });
    await page.getByText('Updated task', { exact: true }).waitFor();
    const task = page.getByRole('checkbox');
    assert.ok(await task.isEnabled());
    assert.ok(!(await read()).some(message => message.type === 'edit'), 'host updates in Reading Mode leave Markdown untouched');
    await task.focus();
    const taskScroll = await scrollY();
    await page.keyboard.press('Space');
    assert.equal(await editor.getAttribute('contenteditable'), 'true');
    assert.equal(await task.isChecked(), false);
    assert.equal(await scrollY(), taskScroll, 'keyboard toggle leaves the scroll position alone');

    await page.reload();
    await checkReadingEdits(page);
    await page.reload();
    await checkGitColours(page);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`Passed reading, editing in Reading Mode and Git colours in ${theme} at ${width}px`);
  }
} finally {
  await browser.close();
}
