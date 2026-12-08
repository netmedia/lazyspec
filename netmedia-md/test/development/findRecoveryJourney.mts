import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import type { HostMessage, WebviewMessage } from '../../src/protocol.ts';

const browser = await chromium.launch({
  executablePath: process.env.MD_CHROMIUM ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
});
try {
  for (const [theme, width] of [['light', 460], ['dark', 1440]] as const) {
    const page = await browser.newPage({ viewport: { width, height: 740 } });
    const input = '# Find test\n\nFind **this**. Find this.\n';
    const savedDraft = '# Recovered after reload\n';
    await page.addInitScript(draft => {
      type Bridge = { postMessage(message: WebviewMessage): void; getState(): unknown; setState(state: unknown): void };
      const observed = { messages: [] as WebviewMessage[], checkpoint: { pendingMarkdown: draft } as unknown };
      Object.assign(window, { observed });
      let acquire: () => Bridge;
      Object.defineProperty(window, 'acquireVsCodeApi', {
        get: () => acquire,
        set: value => {
          acquire = () => ({
            ...value(),
            getState: () => observed.checkpoint,
            setState: state => { observed.checkpoint = state; },
            postMessage: message => { observed.messages.push(message); },
          });
        },
      });
    }, savedDraft);
    await page.goto(pathToFileURL(join(import.meta.dirname, '../../src/webview/dev.html')).href + '?clean&theme=' + theme);
    const send = (message: HostMessage) => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
    const read = () => page.evaluate(() => (window as unknown as {
      observed: { messages: WebviewMessage[]; checkpoint: { pendingMarkdown?: string } };
    }).observed);
    await send({ type: 'update', version: 1, markdown: input });
    await page.getByRole('heading', { name: 'Find test' }).waitFor();
    const stored = (await read()).messages.find(m => m.type === 'recoverDraft');
    assert.equal(stored?.markdown, savedDraft);
    assert.ok(stored?.requestId);
    await send({ type: 'draftStored', requestId: stored.requestId });
    assert.equal((await read()).checkpoint.pendingMarkdown, undefined);

    const editor = page.locator('.tiptap');
    await editor.focus();
    await page.keyboard.press('ControlOrMeta+f');
    const search = page.getByRole('searchbox', { name: 'Find in document' });
    await search.fill('FIND THIS');
    const count = page.getByRole('search', { name: 'Find in document' }).getByRole('status');
    assert.equal(await count.innerText(), '1 of 2');
    await search.press('Enter');
    assert.equal(await count.innerText(), '2 of 2');
    await search.press('Shift+Enter');
    assert.equal(await count.innerText(), '1 of 2');
    await search.press('Escape');
    assert.equal(await search.isVisible(), false);
    assert.ok(await editor.evaluate(el => el === document.activeElement));
    assert.ok(!(await read()).messages.some(m => m.type === 'edit'), 'Find leaves Markdown untouched');

    await page.keyboard.press('End');
    await page.keyboard.insertText(' Local draft');
    assert.match((await read()).checkpoint.pendingMarkdown ?? '', /Local draft/);
    await send({ type: 'update', version: 2, markdown: '# External changes\n' });
    await page.getByRole('heading', { name: 'External changes' }).waitFor();
    const conflict = (await read()).messages.filter(m => m.type === 'recoverDraft').at(-1);
    assert.match(conflict?.markdown ?? '', /Local draft/);
    assert.notEqual(conflict?.requestId, stored.requestId);
    await page.close();
    console.log(`Passed Find, keyboard focus, reload recovery and source conflict in ${theme} at ${width}px`);
  }
} finally {
  await browser.close();
}
