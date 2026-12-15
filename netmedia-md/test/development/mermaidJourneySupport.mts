// Browser harness for diagram journeys, including a renderer download held until the cold-tab test releases it.
import type { WebviewMessage } from '../../src/protocol.ts';
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Browser, Locator, Page } from 'playwright-core';

declare global {
  interface Window { diagramJourneyMessages: WebviewMessage[] }
  interface Window { diagramPngs: { width: number; height: number; pixel: number[] }[] }
}

export type Point = { x: number; y: number };

const extension = resolve(import.meta.dirname, '../..');

const evidence = process.env.MD_EVIDENCE || resolve(extension, '../plans/evidence/md/mermaid-ux');

export const blockSelector = '.md-mermaid-block';

export const artworkSelector = '.md-preview-artwork > svg';

export const activeSelector = '.md-preview-visual-mode';

export async function withPage(browser: Browser, { width = 1380, theme = 'light', diagram = false, cold = false }, run: (page: Page) => Promise<void>) {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(8_000);
  try {
    await page.addInitScript(() => {
      window.diagramJourneyMessages = [];
      let wrapped: (() => { postMessage(message: WebviewMessage): void }) | undefined;
      Object.defineProperty(window, 'acquireVsCodeApi', {
        get: () => wrapped,
        set(factory: () => { postMessage(message: WebviewMessage): void }) {
          wrapped = () => {
            const api = factory();
            return {
              ...api,
              postMessage(message: WebviewMessage) {
                window.diagramJourneyMessages.push(structuredClone(message));
                api.postMessage(message);
                if (message.type === 'edit') queueMicrotask(() => {
                  window.dispatchEvent(new MessageEvent('message', {
                    data: { type: 'editAccepted', revision: message.revision },
                  }));
                });
              },
            };
          };
        },
      });
    });
    if (cold) {
      let release!: () => void;
      const download = new Promise<void>(resolve => { release = resolve; });
      await page.exposeFunction('releaseDiagramRenderer', release);
      await page.route('**/mermaid.js', async route => { await download; await route.continue(); });
    }
    const url = pathToFileURL(join(extension, 'src/webview/dev.html'));
    url.search = new URLSearchParams({ clean: '', theme, ...(diagram ? { diagram: '' } : {}) }).toString();
    await page.goto(url.href, { waitUntil: cold ? 'domcontentloaded' : 'load' });
    await page.locator('.ProseMirror h1').first().waitFor();
    await run(page);
    assert.deepEqual(errors, [], 'No uncaught webview errors');
  } finally {
    await page.close();
  }
}

export async function load(page: Page, markdown: string, version = 100) {
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), {
    type: 'update', markdown, version,
  });
}

export const artwork = (block: Locator) => block.locator(artworkSelector);

export const canvas = (block: Locator) => block.locator('.md-dg-canvas');

export const edit = (block: Locator) => block.getByRole('button', { name: 'Edit diagram', exact: true });

export const done = (block: Locator) => block.getByRole('button', { name: 'Done editing the diagram', exact: true });

export const source = (block: Locator) => block.getByRole('button', { name: 'Source', exact: true });

const preview = (block: Locator) => block.getByRole('button', { name: 'Preview', exact: true });

export const shape = (block: Locator, label: string | RegExp) => artwork(block).locator('g.node').filter({ hasText: label });

export const edges = (block: Locator) => artwork(block).locator('path.flowchart-link');

export const rename = (block: Locator) => block.locator('.md-dg-rename');

export function messages<T extends WebviewMessage['type']>(page: Page, ...types: T[]) {
  return page.evaluate(types => window.diagramJourneyMessages.filter((message): message is Extract<WebviewMessage, { type: T }> => (types as string[]).includes(message.type)), types);
}

export async function editAt(page: Page, count: number) {
  await page.waitForFunction(count => window.diagramJourneyMessages.filter(message => message.type === 'edit').length >= count, count);
  const edits = await messages(page, 'edit');
  assert.equal(edits.length, count, 'Exactly one host edit for each completed action');
  return edits.at(-1)!.markdown;
}

export async function save(page: Page) {
  const prior = (await messages(page, 'saveDocument')).length;
  await page.keyboard.press('Control+s');
  await page.waitForFunction(prior => window.diagramJourneyMessages.filter(message => message.type === 'saveDocument').length === prior + 1, prior);
}

export function focused(locator: Locator) {
  return locator.evaluate(element => document.activeElement === element);
}

export async function align(block: Locator, top = 145) {
  await block.evaluate((element, top) => {
    window.scrollBy(0, element.getBoundingClientRect().top - top);
  }, top);
}

export async function geometry(block: Locator) {
  return artwork(block).evaluate(svg => {
    function box(element: Element) {
      const rect = element.getBoundingClientRect();
      return [rect.x, rect.y, rect.width, rect.height].map(value => Math.round(value * 100) / 100);
    }
    return {
      scroll: [window.scrollX, window.scrollY],
      svg: box(svg),
      viewBox: svg.getAttribute('viewBox'),
      nodes: Array.from(svg.querySelectorAll('g.node'), box),
      connectors: Array.from(svg.querySelectorAll('path.flowchart-link'), edge => edge.getAttribute('d')),
    };
  });
}

export async function screenshots(page: Page, label: string) {
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, label + '.png'), animations: 'disabled' });
}

export async function point(locator: Locator) {
  const box = await locator.boundingBox();
  assert.ok(box, 'Expected a rendered control');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

export async function drag(page: Page, start: Point, end: Point, whileDragging?: () => Promise<void>) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  try {
    await page.mouse.move(end.x, end.y, { steps: 8 });
    if (whileDragging) await whileDragging();
  } finally {
    await page.mouse.up();
  }
}

export async function selectConnector(page: Page, edge: Locator) {
  const at = await edge.evaluate(path => {
    const line = path as SVGPathElement;
    const point = line.getPointAtLength(line.getTotalLength() / 2).matrixTransform(line.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(at.x, at.y);
}

export async function insertTemplate(page: Page, name: string, query: string) {
  await page.locator('.ProseMirror').focus();
  await page.keyboard.type('/' + query);
  await page.getByRole('listbox', { name: 'Insert block' })
    .getByRole('option').filter({ has: page.getByText(name, { exact: true }) }).click();
}
