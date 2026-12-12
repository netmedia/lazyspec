// Check the export commands against the real webview (the host is captured so Google never receives the fixture).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import type { HostMessage, PageAction, WebviewMessage } from '../../src/protocol.ts';
import { hardenExport } from '../../src/shared/hardenExport.ts';

const browser = await chromium.launch({
  executablePath: process.env.MD_CHROMIUM ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true,
});
try {
  const page = await browser.newPage();
  const messages: WebviewMessage[] = [];
  await page.exposeFunction('recordExport', (message: WebviewMessage) => { messages.push(message); });
  await page.addInitScript(() => {
    type API = { postMessage(message: WebviewMessage): void };
    let wrapped: (() => API) | undefined;
    Object.defineProperty(window, 'acquireVsCodeApi', {
      get: () => wrapped,
      set: (acquire: () => API) => { wrapped = () => {
        const api = acquire();
        return { postMessage(message) {
          void (window as unknown as { recordExport(m: WebviewMessage): Promise<void> }).recordExport(message);
          api.postMessage(message);
        } };
      }; },
    });
  });
  await page.goto(pathToFileURL(join(import.meta.dirname, '../../src/webview/dev.html')).href + '?clean&theme=dark');
  await page.getByRole('heading', { name: 'Q4 Platform Plan' }).waitFor();
  const send = (message: HostMessage) => page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), message);
  const action = (name: PageAction) => send({ type: 'pageAction', action: name });
  const until = async <T,>(find: () => T | undefined): Promise<T> => {
    for (let i = 0; i < 150; i++) {
      const item = find();
      if (item) return item;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error('Expected export message was not posted');
  };
  await send({ type: 'update', version: 100, markdown: [
    '# Handoff report', '', 'A **bold** brief with a [reference](https://example.com/guide).', '',
    '4. First', '   - Nested', '', '| Stage | State |', '|---|---|', '| Review | Ready |', '',
    '```mermaid', 'flowchart LR', '  A[Draft] --> B[Review]', '```', '',
    '```mermaid', 'invalid diagram source', '```',
  ].join('\n') });
  await page.getByRole('heading', { name: 'Handoff report' }).waitFor();
  await action('docx');
  const docx = await until(() => messages.find((m): m is Extract<WebviewMessage, { type: 'savePageExport' }> => m.type === 'savePageExport' && m.kind === 'docx'));
  assert.ok(docx.nodes?.some(n => n.tag === 'img' && n.png?.startsWith('iVBORw0KGgo')));
  assert.match(JSON.stringify(docx.nodes), /invalid diagram source/);
  assert.equal(docx.warnings?.diagramsAsSource, 1);
  if (process.env.MD_EXPORT_TREE) await writeFile(process.env.MD_EXPORT_TREE, JSON.stringify(docx.nodes));
  await action('googleDocs');
  const formatted = await until(() => messages.find((m): m is Extract<WebviewMessage, { type: 'savePageExport' }> => m.type === 'savePageExport' && m.kind === 'googleDocs'));
  assert.ok(formatted.nodes?.some(n => n.tag === 'img' && n.png));
  await action('googleMarkdown');
  const markdown = await until(() => messages.find((m): m is Extract<WebviewMessage, { type: 'savePageExport' }> => m.type === 'savePageExport' && m.kind === 'googleMarkdown'));
  assert.equal(markdown.nodes, undefined);
  await action('exportPdf');
  const pdf = await until(() => messages.find((m): m is Extract<WebviewMessage, { type: 'exportPdf' }> => m.type === 'exportPdf'));
  assert.match(pdf.html, /md-print-diagram"><svg/);
  assert.match(pdf.html, /invalid diagram source/);
  assert.equal(pdf.warnings?.diagramsAsSource, 1);
  assert.equal(messages.some(m => m.type === 'edit'), false);
  console.log('Passed PDF, Word, formatted Google Docs and Markdown handoff, with rendered Mermaid and invalid-source fallback');

  const evidence = process.env.MD_EXPORT_PDF_DIR;
  if (evidence) {
    const screenshot = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 460;
      canvas.height = 3600;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#dde6f0';
      ctx.fillRect(0, 0, 460, 3600);
      ctx.fillStyle = '#ff00bf';
      ctx.fillRect(0, 0, 460, 180);
      ctx.fillStyle = '#00ff35';
      ctx.fillRect(0, 3420, 460, 180);
      return canvas.toDataURL();
    });
    const longFlow = Array.from({ length: 26 }, (_, i) => {
      const from = i === 0 ? 's0[PRINTSTART]' : `s${i}`;
      const to = i === 25 ? 's26[PRINTEND]' : `s${i + 1}[Stage ${i + 1}]`;
      return `  ${from} --> ${to}`;
    });
    await send({ type: 'update', version: 101, markdown: [
      '# Print pagination', '', ...Array.from({ length: 15 }, (_, i) => `Context paragraph ${i + 1}. It should stay readable.` + '\n'),
      '```mermaid', 'flowchart TD', ...longFlow, '```', '',
      '```mermaid', 'flowchart LR', '  a[SHORTSTART] --> b[SHORTEND]', '```', '',
      `![Oversized screenshot](${screenshot})`, '',
      'FOLLOWINGTEXT',
    ].join('\n') });
    await page.getByRole('heading', { name: 'Print pagination' }).waitFor();
    await action('exportPdf');
    const print = await until(() => messages.find((m): m is Extract<WebviewMessage, { type: 'exportPdf' }> =>
      m.type === 'exportPdf' && m.title === 'Print pagination'));
    await mkdir(evidence, { recursive: true });
    await writeFile(join(evidence, 'oversized-screenshot.png'), Buffer.from(screenshot.split(',')[1], 'base64'));
    const printPage = await browser.newPage();
    await printPage.evaluate(() => { window.print = () => {}; });
    await printPage.setContent(hardenExport(print.html), { waitUntil: 'load' });
    for (const [format, landscape] of [['A4', false], ['Letter', false], ['A4', true]] as const) {
      const file = join(evidence, `${format}-${landscape ? 'landscape' : 'portrait'}.pdf`);
      await printPage.pdf({ path: file, format, landscape, printBackground: true });
      const pages = execFileSync('pdf-cli', ['text', file], { encoding: 'utf8' }).split('\f');
      for (const [first, last] of [['PRINTSTART', 'PRINTEND'], ['SHORTSTART', 'SHORTEND']]) {
        assert.ok(pages.some(text => text.includes(first) && text.includes(last)), `${file} split ${first} and ${last}`);
      }
      assert.ok(pages.at(-1)?.includes('FOLLOWINGTEXT') || pages.at(-2)?.includes('FOLLOWINGTEXT'));
      const raster = join(evidence, 'pagination-page.png');
      const pageCount = JSON.parse(execFileSync('pdf-cli', ['info', file], { encoding: 'utf8' })).pages;
      const screenshotPages: number[] = [];
      for (let index = 1; index <= pageCount; index++) {
        execFileSync('pdf-cli', ['render', file, '--page', String(index), '--dpi', '36', '--out', raster]);
        const png = (await readFile(raster)).toString('base64');
        const marks = await printPage.evaluate(async data => {
          const img = new Image();
          img.src = 'data:image/png;base64,' + data;
          await img.decode();
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(img, 0, 0);
          const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let top = false, bottom = false;
          for (let i = 0; i < pixels.length; i += 4) {
            top ||= pixels[i] > 220 && pixels[i + 1] < 40 && pixels[i + 2] > 150;
            bottom ||= pixels[i] < 40 && pixels[i + 1] > 220 && pixels[i + 2] < 100;
          }
          return { top, bottom };
        }, png);
        if (marks.top || marks.bottom) {
          assert.ok(marks.top && marks.bottom, `${file} split the screenshot on page ${index}`);
          screenshotPages.push(index);
        }
      }
      assert.equal(screenshotPages.length, 1, 'Both ends of the screenshot appear on one page');
      console.log(`Passed per-graphic pagination in ${format} ${landscape ? 'landscape' : 'portrait'}`);
    }
    await printPage.close();
  }
} finally {
  await browser.close();
}
