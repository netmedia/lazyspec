// Drives the rebuilt webview in throwaway Chromium sessions.
// From extension/: npm run build, then node test/development/mermaidJourney.mts
// MD_CHROMIUM overrides the installed Google Chrome executable. MD_EVIDENCE overrides the screenshot directory.
// MD_MERMAID_CASE can select modes, designer, appearance, creation, or recovery while debugging.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { chromium, type Browser, type Locator, type Page } from 'playwright-core';
import { DEFAULT_SETTINGS, PAGE_WIDTH_PRESETS, type DiagramStyle, type WebviewMessage } from '../../src/protocol.ts';
import { fence, otherKinds, tall, wide } from './mermaidFixtures.mts';

declare global {
  interface Window { diagramJourneyMessages: WebviewMessage[] }
  interface Window { diagramPngs: { width: number; height: number; pixel: number[] }[] }
}
type Point = { x: number; y: number };
const extension = resolve(import.meta.dirname, '../..');
const evidence = process.env.MD_EVIDENCE || resolve(extension, '../plans/evidence/md/mermaid-ux');
const chromiumPath = process.env.MD_CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const blockSelector = '.md-mermaid-block';
const artworkSelector = '.md-preview-artwork > svg';
const activeSelector = '.md-preview-visual-mode';

async function withPage(browser: Browser, { width = 1380, theme = 'light', diagram = false, cold = false }, run: (page: Page) => Promise<void>) {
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
    if (cold) await page.addInitScript(() => {
      const append = HTMLHeadElement.prototype.append;
      HTMLHeadElement.prototype.append = function (...nodes) {
        if (nodes.some(node => node instanceof HTMLScriptElement && node.src.endsWith('/mermaid.js'))) {
          Object.assign(window, { releaseDiagramRenderer: () => append.apply(this, nodes) });
        } else append.apply(this, nodes);
      };
    });
    const url = pathToFileURL(join(extension, 'src/webview/dev.html'));
    url.search = new URLSearchParams({ clean: '', theme, ...(diagram ? { diagram: '' } : {}) }).toString();
    await page.goto(url.href);
    await page.locator('.ProseMirror h1').first().waitFor();
    await run(page);
    assert.deepEqual(errors, [], 'No uncaught webview errors');
  } finally {
    await page.close();
  }
}

async function load(page: Page, markdown: string, version = 100) {
  await page.evaluate(data => window.dispatchEvent(new MessageEvent('message', { data })), {
    type: 'update', markdown, version,
  });
}

const artwork = (block: Locator) => block.locator(artworkSelector);
const canvas = (block: Locator) => block.locator('.md-dg-canvas');
const edit = (block: Locator) => block.getByRole('button', { name: 'Edit diagram', exact: true });
const done = (block: Locator) => block.getByRole('button', { name: 'Done editing the diagram', exact: true });
const source = (block: Locator) => block.getByRole('button', { name: 'Source', exact: true });
const preview = (block: Locator) => block.getByRole('button', { name: 'Preview', exact: true });
const shape = (block: Locator, label: string | RegExp) => artwork(block).locator('g.node').filter({ hasText: label });
const edges = (block: Locator) => artwork(block).locator('path.flowchart-link');
const rename = (block: Locator) => block.locator('.md-dg-rename');

function messages<T extends WebviewMessage['type']>(page: Page, ...types: T[]) {
  return page.evaluate(types => window.diagramJourneyMessages.filter((message): message is Extract<WebviewMessage, { type: T }> => (types as string[]).includes(message.type)), types);
}

async function editAt(page: Page, count: number) {
  await page.waitForFunction(count => window.diagramJourneyMessages.filter(message => message.type === 'edit').length >= count, count);
  const edits = await messages(page, 'edit');
  assert.equal(edits.length, count, 'Exactly one host edit for each completed action');
  return edits.at(-1)!.markdown;
}

async function save(page: Page) {
  const prior = (await messages(page, 'saveDocument')).length;
  await page.keyboard.press('Control+s');
  await page.waitForFunction(prior => window.diagramJourneyMessages.filter(message => message.type === 'saveDocument').length === prior + 1, prior);
}

function focused(locator: Locator) {
  return locator.evaluate(element => document.activeElement === element);
}

async function align(block: Locator, top = 145) {
  await block.evaluate((element, top) => {
    window.scrollBy(0, element.getBoundingClientRect().top - top);
  }, top);
}

async function geometry(block: Locator) {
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

async function screenshots(page: Page, label: string) {
  await mkdir(evidence, { recursive: true });
  await page.screenshot({ path: join(evidence, label + '.png'), animations: 'disabled' });
}

async function tabHandoffJourney(page: Page) {
  await load(page, '# Opening workflow\n\n' + fence('flowchart TD\nA["Receive"] --> B["Review"]'));
  const block = page.locator(blockSelector);
  await block.locator('.md-dg-bar').waitFor();
  await block.getByText('Rendering diagram…', { exact: true }).waitFor();
  assert.equal(await artwork(block).count(), 0, 'The editor frame precedes the cold renderer');
  const viewport = canvas(block);
  await viewport.waitFor();
  assert.ok(await focused(viewport));
  assert.equal(await viewport.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await page.evaluate(() => (window as unknown as { releaseDiagramRenderer: () => void }).releaseDiagramRenderer());
  await shape(block, 'Receive').waitFor();
  await block.getByText('Rendering diagram…', { exact: true }).waitFor({ state: 'hidden' });
  const svg = await artwork(block).elementHandle();
  const before = await geometry(block);
  const source = block.getByRole('button', { name: 'Edit the diagram source' });
  if (!await source.isVisible()) await block.getByRole('button', { name: 'More diagram controls' }).click();
  await source.click();
  await page.waitForFunction(() => window.diagramJourneyMessages.some(message => message.type === 'showSource'));
  assert.deepEqual(await geometry(block), before, 'Source keeps the mounted editor and artwork');
  assert.ok(await svg?.evaluate(node => node.isConnected));
  assert.equal((await messages(page, 'edit')).length, 0, 'Opening the tab and Source are view-only');
  const step = shape(block, 'Receive');
  const beforeSelection = await geometry(block);
  await step.click();
  assert.deepEqual(await geometry(block), beforeSelection, 'Selecting a step leaves the tab canvas in place');
  assert.equal(await block.locator('.md-dg-inspector:not([hidden])').count(), 0);
  await step.dblclick();
  await rename(block).fill('Receive request');
  await done(block).evaluate(button => (button as HTMLButtonElement).click());
  await page.waitForFunction(() => window.diagramJourneyMessages.some(message => message.type === 'closeDiagramTab'));
  const sent = await messages(page, 'edit', 'closeDiagramTab');
  assert.deepEqual(sent.map(message => message.type), ['edit', 'closeDiagramTab'], 'Done flushes the last edit before asking the host to close');
  assert.match(sent[0].type === 'edit' ? sent[0].markdown : '', /Receive request/);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.equal(await block.locator('.md-dg-bar').count(), 1, 'Done leaves the editor in place until the host closes the tab');
}

async function invalidTabHandoffJourney(page: Page) {
  await load(page, '# Invalid workflow\n\n' + fence('flowchart TD\nA -->|broken'));
  const block = page.locator(blockSelector);
  await page.evaluate(() => (window as unknown as { releaseDiagramRenderer: () => void }).releaseDiagramRenderer());
  await block.locator('.md-preview-diagnostics').waitFor();
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => {
    const bar = document.querySelector('.md-preview-actions');
    return bar && getComputedStyle(bar).opacity === '1';
  });
  assert.ok(await source(block).isVisible(), 'An invalid tab has a visible Source recovery action');
  assert.equal(await block.locator('.md-dg-bar').count(), 0);
}

async function appearanceJourney(page: Page, theme: string) {
  await load(page, '# Release workflow\n\n' + fence(`flowchart LR
  subgraph build["Build and review"]
    A([Start]) --> B{Checks pass?}
    B -->|Retry| A
  end
  subgraph release["Release"]
    C[Publish] --> D[(Archive)]
  end
  B -->|Approved| C
  style D fill:#b9decf,stroke:#37765d,color:#132d24`));
  const block = page.locator(blockSelector);
  const drawing = artwork(block);
  await drawing.waitFor();
  const read = () => drawing.evaluate(svg => {
    const css = (selector: string) => getComputedStyle(svg.querySelector(selector)!);
    return {
      tint: css('.cluster > rect').fill, radius: css('.cluster > rect').rx,
      arrow: css('marker path').fill, edge: css('.edgeLabel text').fontSize,
      label: css('.edgeLabel rect').opacity, title: css('.cluster-label text').fontWeight,
      authored: css('g.node[id*="-D-"] path').fill,
    };
  });
  const setStyle = async (diagramStyle: DiagramStyle) => {
    const id = await drawing.getAttribute('id');
    await page.evaluate(settings => window.dispatchEvent(new MessageEvent('message', { data: { type: 'settings', settings } })),
      { ...DEFAULT_SETTINGS, diagramEditor: 'inline', diagramStyle });
    await page.waitForFunction(id => document.querySelector('.md-preview-artwork > svg')?.id !== id, id);
  };
  const report = await read();
  assert.deepEqual([report.radius, report.edge, report.label, report.title, report.authored], ['8px', '14px', '1', '600', 'rgb(185, 222, 207)']);
  await screenshots(page, 'report-' + theme);
  await setStyle('blueprint');
  const blueprint = await read();
  assert.equal(blueprint.radius, '2px');
  assert.notEqual(blueprint.tint, report.tint);
  assert.notEqual(blueprint.arrow, report.arrow);
  assert.equal(blueprint.authored, report.authored);
  await screenshots(page, 'blueprint-' + theme);
  await edit(block).click();
  assert.deepEqual(await read(), blueprint);
  await setStyle('report');
  assert.deepEqual(await read(), report, 'Cached preset restores the same artwork in the designer');
  await done(block).click();

  await setStyle('blueprint');
  await block.getByRole('button', { name: 'Zoom diagram', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'Mermaid diagram' });
  const viewerArrow = viewer.locator('.md-diagram-artwork marker path').first();
  const arrowFill = () => viewerArrow.evaluate(el => getComputedStyle(el).fill);
  assert.equal(await arrowFill(), blueprint.arrow);
  await viewer.getByRole('button', { name: 'Preview in Print colours' }).click();
  await page.waitForFunction(() => {
    const marker = document.querySelector('.md-diagram-artwork')?.shadowRoot?.querySelector('marker path');
    return marker && getComputedStyle(marker).fill === 'rgb(0, 0, 0)';
  });
  await viewer.getByRole('button', { name: 'Preview in Auto colours' }).click();
  assert.equal(await arrowFill(), blueprint.arrow);
  await page.keyboard.press('Escape');
  assert.equal((await messages(page, 'edit')).length, 0);
}

async function designerJourney(page: Page, label: string) {
  const block = page.locator('.md-super-edit');
  const toolbar = block.locator('.md-dg-bar');
  const source = toolbar.getByRole('button', { name: 'Edit the diagram source' });
  await toolbar.waitFor();
  await block.locator('.md-dg-side').waitFor();
  assert.equal(await toolbar.locator('.md-dg-group-cap').count(), 0);
  const more = toolbar.getByRole('button', { name: 'More diagram controls', exact: true });
  const width = page.viewportSize()!.width;
  const checkRow = async () => {
    await page.waitForFunction(() => {
      const toolbar = document.querySelector('.md-super-edit .md-dg-bar');
      const done = toolbar?.querySelector('.md-dg-primary');
      return toolbar && done && done.getBoundingClientRect().right < toolbar.getBoundingClientRect().right;
    });
    const bar = (await toolbar.boundingBox())!;
    const finish = (await done(block).boundingBox())!;
    assert.ok(finish.x + finish.width < bar.x + bar.width, 'Done fits inside the toolbar');
    assert.ok(bar.height <= 42, 'Toolbar stays on one row');
    const fits = await toolbar.evaluate(el => {
      const bar = el.getBoundingClientRect();
      return [...el.querySelectorAll(':scope > :is(button, .md-dg-group)')].every(control => {
        if (getComputedStyle(control).visibility === 'hidden' || !control.getClientRects().length) return true;
        const box = control.getBoundingClientRect();
        return box.left >= bar.left && box.right <= bar.right && box.top >= bar.top && box.bottom <= bar.bottom;
      });
    });
    assert.ok(fits, 'All controls on the row are inside the toolbar');
  };
  await checkRow();
  await page.setViewportSize({ width: 320, height: 900 });
  await more.waitFor();
  await checkRow();
  await more.press('Enter');
  const overflow = page.getByRole('dialog', { name: 'More diagram controls' });
  await overflow.getByRole('group', { name: 'Lines' }).waitFor();
  await overflow.getByRole('group', { name: 'Step' }).waitFor();
  await block.locator('.md-dg-side-rail').waitFor();
  assert.ok(await overflow.getByRole('button', { name: 'Arrow line', exact: true }).evaluate(control => {
    const box = control.getBoundingClientRect();
    return control.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }), 'The Shapes rail must not cover the overflow controls');
  if (width === 650) await screenshots(page, 'designer-overflow-' + label);
  await page.keyboard.press('Escape');
  assert.equal(await focused(more), true);
  await page.setViewportSize({ width, height: 900 });
  await checkRow();
  assert.equal(await toolbar.locator('button[aria-label="Restore automatic layout and routes"]').isDisabled(), true);
  await screenshots(page, 'designer-' + label);

  assert.equal((await messages(page, 'edit')).length, 0, 'Opening the designer never writes');
  await shape(block, 'Draft').click();
  await page.keyboard.press('F2');
  await rename(block).fill('Prepare');
  await rename(block).press('Enter');
  assert.match(await editAt(page, 1), /Prepare/);
  await save(page);
  if (!await source.isVisible()) await more.click();
  await source.click();
  assert.equal((await messages(page, 'showSource')).length, 1);
  assert.equal((await messages(page, 'edit')).length, 1, 'Opening Source never writes');
  await done(block).click();
  assert.equal((await messages(page, 'closeDiagramTab')).length, 1);
}

async function groupJourney(page: Page, theme: string) {
  const flow = `flowchart TD
  subgraph pale["⑤ Catalog: repeatable, calibrated hours (accuracy)"]
    A["Actuals per ID"]
    subgraph dark["Dark nested group"]
      B["Catalog modules"]
    end
    subgraph glass["Transparent nested group"]
      D["Calibrate"]
    end
    A --> B
    A --> D
  end
  subgraph faded["Transparent group"]
    C["Publish"]
  end
  style pale fill:#f1f1f1,stroke:#999,stroke-dasharray:4 3,color:#e6edf3
  classDef ink fill:#202124,stroke:#333,color:#282828
  class dark ink
  style glass fill:none,stroke:#888
  style faded fill:none,stroke:#888`;
  await load(page, '# Grouped workflow\n\n' + fence(flow));
  const block = page.locator(blockSelector);
  const drawing = artwork(block);
  await drawing.waitFor();
  const getGroup = (name: string) => drawing.locator('g.cluster').filter({ has: page.locator('.cluster-label', { hasText: name }) });
  const read = (name: string) => getGroup(name).evaluate(group => {
    const rect = getComputedStyle(group.querySelector(':scope > rect')!);
    const title = getComputedStyle(group.querySelector(':scope > .cluster-label tspan')!);
    return { bg: rect.fill, fg: title.fill, dash: rect.strokeDasharray };
  });
  const ratio = (a: string, b: string) => {
    const luminance = (s: string) => s.match(/\d+/g)!.slice(0, 3).map(channel => {
      const c = Number(channel) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const levels = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (levels[0] + 0.05) / (levels[1] + 0.05);
  };
  const pale = await read('⑤ Catalog');
  assert.equal(pale.bg, 'rgb(241, 241, 241)');
  assert.equal(pale.dash, '4px, 3px');
  assert.ok(ratio(pale.bg, pale.fg) >= 4.5, JSON.stringify(pale));
  const spacing = await getGroup('⑤ Catalog').evaluate(group => {
    const rect = group.querySelector<SVGRectElement>(':scope > rect')!.getBoundingClientRect();
    const label = group.querySelector<SVGElement>(':scope > .cluster-label')!;
    const caption = label.getBoundingClientRect();
    return {
      left: caption.left - rect.left, right: rect.right - caption.right, top: caption.top - rect.top,
      title: parseFloat(getComputedStyle(label.querySelector('text')!).fontSize),
      node: parseFloat(getComputedStyle(group.closest('svg')!.querySelector('g.node text')!).fontSize),
    };
  });
  assert.ok(spacing.left > 8 && spacing.right > 8 && spacing.top >= 8 && spacing.title < spacing.node, JSON.stringify(spacing));
  const dark = await read('Dark nested group');
  assert.equal(dark.bg, 'rgb(32, 33, 36)');
  assert.ok(ratio(dark.bg, dark.fg) >= 4.5, JSON.stringify(dark));
  const clipping = await drawing.evaluate(svg => {
    const label = [...svg.querySelectorAll('.cluster-label')].find(label => label.textContent === 'Dark nested group')!;
    const box = label.getBoundingClientRect();
    let crossed = false;
    let cut = false;
    let nearby = false;
    for (const link of svg.querySelectorAll<SVGPathElement>('g.edgePaths path.flowchart-link')) {
      const layer = link.closest<SVGGElement>('g.edgePaths')!;
      const id = layer.getAttribute('clip-path')?.slice(5, -1);
      const clip = id ? svg.querySelector<SVGPathElement>(`#${CSS.escape(id)} path`) : null;
      for (let i = 0; i <= link.getTotalLength(); i++) {
        const p = link.getPointAtLength(i).matrixTransform(link.getScreenCTM()!);
        if (p.x >= box.left && p.x <= box.right && p.y >= box.top && p.y <= box.bottom) {
          crossed = true;
          if (clip && !clip.isPointInFill(p.matrixTransform(layer.getScreenCTM()!.inverse()))) cut = true;
        } else if (clip && p.y < box.top - 8 && clip.isPointInFill(p.matrixTransform(layer.getScreenCTM()!.inverse()))) {
          nearby = true;
        }
      }
    }
    return { crossed, cut, nearby };
  });
  assert.deepEqual(clipping, { crossed: true, cut: true, nearby: true });
  const transparent = await read('Transparent group');
  assert.equal(transparent.bg, 'none');
  assert.ok(ratio(theme === 'dark' ? 'rgb(22, 27, 34)' : 'rgb(255, 255, 255)', transparent.fg) >= 4.5);
  const glass = await read('Transparent nested group');
  assert.equal(glass.bg, 'none');
  assert.ok(ratio(pale.bg, glass.fg) >= 4.5, JSON.stringify(glass));
  assert.equal((await messages(page, 'edit')).length, 0, 'Repair only affects rendering');
  await edit(block).click();
  await block.getByRole('button', { name: 'Groups', exact: true }).click();
  const picker = block.getByRole('combobox', { name: 'Background for ⑤ Catalog: repeatable, calibrated hours (accuracy)' });
  await picker.selectOption('Violet');
  assert.match(await editAt(page, 1), /style pale fill:#f1e5fa,stroke:#744694/);
  const previousFill = theme === 'dark' ? 'rgb(56, 38, 74)' : 'rgb(241, 229, 250)';
  await page.waitForFunction(fill => Array.from(document.querySelectorAll('g.cluster > rect')).some(rect => getComputedStyle(rect).fill === fill), previousFill);
  const themed = await read('⑤ Catalog');
  assert.ok(ratio(themed.bg, themed.fg) >= 4.5);
  await picker.selectOption('');
  const restored = await editAt(page, 2);
  assert.ok(restored.includes('style pale fill:#f1f1f1,stroke:#999,stroke-dasharray:4 3,color:#e6edf3'));
  assert.doesNotMatch(restored, /#f1e5fa/);
  await page.keyboard.press('Escape');
  await screenshots(page, 'group-contrast-' + theme);
}

async function tallNavigation(page: Page, editor: boolean) {
  const long = 'flowchart TD\n' + Array.from({ length: 26 }, (_, i) => `  Step${i + 1} --> Step${i + 2}`).join('\n');
  await load(page, '# Tall diagram\n\n' + fence(long) + '\n\nAfter the diagram.');
  const block = page.locator(blockSelector);
  await shape(block, /^Step27$/).waitFor({ state: 'attached' });
  const map = block.locator('.md-diagram-minimap');
  await map.waitFor();
  const rect = (await map.boundingBox())!;
  assert.ok(rect.y >= 0 && rect.y + rect.height <= page.viewportSize()!.height);
  await map.click({ position: { x: rect.width / 2, y: rect.height * 0.75 } });
  if (!editor) {
    await page.waitForFunction(() => window.scrollY > 250);
    await page.mouse.move(page.viewportSize()!.width / 2, 280);
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => {
      const actions = document.querySelector<HTMLElement>('.md-preview-actions[data-docked]');
      return document.body.hasAttribute('data-md-page-scrolling') && actions
        && getComputedStyle(actions).opacity === '0' && getComputedStyle(actions).pointerEvents === 'none';
    });
    await page.waitForFunction(() => {
      const actions = document.querySelector<HTMLElement>('.md-preview-actions');
      const button = actions?.querySelector('.md-preview-edit')?.getBoundingClientRect();
      return actions?.hasAttribute('data-docked') && button && button.top >= 0 && button.bottom < 110 && getComputedStyle(actions).opacity === '1';
    });
    await screenshots(page, 'tall-preview-edit-and-minimap');
    await edit(block).click();
    await canvas(block).waitFor();
  } else {
    await page.waitForFunction(() => document.querySelector('.md-dg-canvas')!.scrollTop > 250);
    await canvas(block).evaluate(el => el.scrollTo(0, 0));
    await shape(block, /^Step2$/).click();
    const properties = block.getByRole('button', { name: 'Selection properties' });
    const panel = block.locator('.md-dg-inspector:not([hidden])');
    await properties.click();
    await panel.waitFor();
    await canvas(block).focus();
    const add = block.getByRole('button', { name: 'Add a step after Step2' });
    await add.waitFor();
    const [nodeBox, addBox] = await Promise.all([shape(block, /^Step2$/).boundingBox(), add.boundingBox()]);
    assert.ok(nodeBox && addBox && addBox.x >= nodeBox.x + nodeBox.width, 'A connected vertical step adds from the flank');
    await page.keyboard.down('Space');
    const at = (await canvas(block).boundingBox())!;
    await page.mouse.move(at.x + at.width / 3, at.y + 120);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 3, at.y + 70);
    await page.mouse.up();
    await page.keyboard.up('Space');
    await panel.waitFor({ state: 'hidden' });
    await properties.click();
    await panel.waitFor();
    await panel.getByRole('textbox', { name: 'Label', exact: true }).focus();
    await screenshots(page, 'super-edit-properties-minimap');
    assert.equal((await messages(page, 'edit')).length, 0, 'Navigation and selection do not write');
  }
}

async function placementJourney(page: Page, label: string) {
  const source = ['flowchart TD', 'subgraph group["This group fills the chart"]',
    ...Array.from({ length: 28 }, (_, i) => `A${i}["Review the outline and confirm the proposed changes"] --> A${i + 1}`),
    'end'].join('\n');
  await load(page, '# Diagram placement\n\n' + fence(source));
  const block = page.locator(blockSelector);
  await artwork(block).waitFor();
  const row = block.locator('.md-preview-actions');
  for (const pageWidth of PAGE_WIDTH_PRESETS) {
    for (const diagramWidth of ['expanded', 'text'] as const) {
      for (const diagramViewer of ['classic', 'next'] as const) {
        await page.evaluate(settings => {
          window.scrollTo(0, 0);
          window.dispatchEvent(new MessageEvent('message', { data: { type: 'settings', settings } }));
        }, { ...DEFAULT_SETTINGS, pageWidth, diagramWidth, diagramViewer, diagramEditor: 'inline' });
        await block.locator('.md-preview-actions:not([data-docked])').waitFor();
        const before = await row.boundingBox();
        const top = await artwork(block).boundingBox();
        assert.ok(before && top && before.y + before.height <= top.y + 1, 'Full controls sit above the drawing');
        assert.ok(before.x >= 0 && before.x + before.width <= page.viewportSize()!.width, 'The full row fits the pane');
        await block.evaluate(element => window.scrollBy(0, element.getBoundingClientRect().top + 190));
        await block.locator('.md-preview-actions[data-docked]').waitFor();
        const docked = await edit(block).boundingBox();
        const drawing = await block.locator('.md-mermaid-render').boundingBox();
        assert.ok(docked && drawing && drawing.x + drawing.width <= docked.x + 1,
          `Inline artwork and dock stay separate in ${label}/${pageWidth}/${diagramWidth}/${diagramViewer}: ${JSON.stringify({ drawing, docked })}`);
        const paneEdge = await page.evaluate(() => document.documentElement.clientWidth);
        assert.ok(docked.x + docked.width <= paneEdge && docked.x + docked.width >= paneEdge - 10,
          'The dock uses the edge of the pane');
        assert.equal(await row.getByRole('button').count(), 1, 'Only the primary action is pinned while reading');
        if (pageWidth === 'normal' && diagramWidth === 'expanded' && diagramViewer === 'classic') {
          await edit(block).hover();
          await screenshots(page, `standard-preview-controls-${label}`);
        }
      }
    }
  }
  await edit(block).press('Enter');
  await canvas(block).waitFor();
  await done(block).click();
  await edit(block).waitFor();
  assert.equal((await messages(page, 'edit')).length, 0, 'Tool placement and editing entry/exit are view-only');
}

async function auditFixesJourney(page: Page) {
  const set = async (uiSize: number) => {
    await page.evaluate(settings => window.dispatchEvent(new MessageEvent('message', { data: { type: 'settings', settings } })), {
      ...DEFAULT_SETTINGS, uiSize, diagramEditor: 'inline',
    });
  };
  const present = (control: Locator) => control.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
  });
  await load(page, '# Audit fixes\n\n' + fence(wide));
  const block = page.locator(blockSelector);
  await artwork(block).waitFor();
  await page.setViewportSize({ width: 214, height: 377 });
  await set(28);
  const more = page.getByRole('button', { name: 'More diagram actions' }).first();
  const diagramZoom = block.getByRole('button', { name: 'Zoom diagram', exact: true });
  await more.waitFor();
  assert.ok(await present(more) && await present(edit(block)) && await present(diagramZoom));
  await more.click();
  const overflow = page.getByRole('dialog', { name: 'More diagram actions' });
  for (const name of ['Source', 'Zoom out', 'Fit diagram', 'Copy diagram as image']) {
    assert.ok(await present(overflow.getByRole('button', { name, exact: true })), name);
  }
  await more.click();
  await overflow.waitFor({ state: 'hidden' });
  await dialogControlCheck();
  await page.setViewportSize({ width: 1500, height: 900 });
  await set(0);
  await more.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 520, height: 680 });
  await page.waitForFunction(() => {
    const svg = document.querySelector<SVGSVGElement>('.md-preview-artwork > svg');
    const label = document.querySelector('.md-preview-actions .md-diagram-percent');
    return svg && label && label.textContent === Math.round(svg.getBoundingClientRect().width / svg.viewBox.baseVal.width * 100) + '%';
  });
  assert.equal((await messages(page, 'edit')).length, 0);

  async function dialogControlCheck() {
    await page.setViewportSize({ width: 320, height: 420 });
    await diagramZoom.click();
    const viewer = page.getByRole('dialog', { name: 'Mermaid diagram' });
    const close = viewer.getByRole('button', { name: 'Close diagram' });
    assert.ok(await present(close));
    const docked = await viewer.locator('.md-diagram-controls').boundingBox();
    assert.ok(docked && docked.height <= 72, 'The viewer toolbar keeps the drawing space');
    await page.keyboard.press('Control+f');
    const find = overflow.getByRole('searchbox', { name: 'Find a step' });
    await find.waitFor();
    assert.ok(await focused(find));
    await find.fill('client');
    await find.press('Control+f');
    assert.deepEqual(await find.evaluate(el => [(el as HTMLInputElement).selectionStart, (el as HTMLInputElement).selectionEnd]), [0, 6]);
    await overflow.getByRole('button', { name: 'Preview in Print colours' }).click();
    await page.waitForFunction(() => document.querySelector('[data-palette="print"]')?.getAttribute('aria-pressed') === 'true');
    await page.keyboard.press('Escape');
    await overflow.waitFor({ state: 'hidden' });
    await close.click();
    await viewer.waitFor({ state: 'hidden' });
    assert.ok(await focused(diagramZoom));
  }
}

async function responsiveFocusJourney(page: Page) {
  await load(page, '# Focus during resize\n\n' + fence(wide));
  const block = page.locator(blockSelector);
  await artwork(block).waitFor();
  await page.setViewportSize({ width: 214, height: 450 });
  const more = block.getByRole('button', { name: 'More diagram actions' });
  const zoom = block.getByRole('button', { name: 'Zoom diagram' });
  await more.focus();
  await page.setViewportSize({ width: 1380, height: 850 });
  await more.waitFor({ state: 'hidden' });
  assert.ok(await focused(zoom), 'Closing overflow on resize keeps focus on a visible action');
  await zoom.press('Enter');
  const viewer = page.getByRole('dialog', { name: 'Mermaid diagram' });
  const find = viewer.getByRole('searchbox', { name: 'Find a step' });
  await find.fill('request');
  await page.setViewportSize({ width: 320, height: 420 });
  const viewerMore = viewer.getByRole('button', { name: 'More diagram actions' });
  await viewerMore.waitFor();
  assert.ok(await focused(viewerMore), 'When Find folds, its visible launcher retains focus');
  await page.keyboard.press('Control+f');
  assert.ok(await focused(find));
  assert.equal(await find.inputValue(), 'request');
  await page.setViewportSize({ width: 1380, height: 850 });
  await viewerMore.waitFor({ state: 'hidden' });
  assert.ok(await focused(find), 'When Find returns to the main row, it retains focus');
}

async function auditEditorFixesJourney(page: Page) {
  const source = 'flowchart LR\nA["Prepare"] --> B["Release"]\nC{"Check?"} -->|Yes| D["Validate"]';
  await load(page, '# Edit audit\n\n' + fence(source));
  const block = page.locator(blockSelector);
  const c = canvas(block);
  await artwork(block).waitFor();
  await c.focus();
  await page.keyboard.press('Control+k');
  const command = block.getByRole('combobox', { name: 'Command' });
  await command.fill('trace Release');
  await command.press('Enter');
  assert.ok(await focused(c));
  const step = artwork(block).locator('g.node.md-dg-sel');
  assert.equal(await step.textContent(), 'Release');
  await c.press('=');
  await c.press('=');
  const properties = block.getByRole('button', { name: 'Selection properties' });
  if (!await properties.isVisible()) await block.getByRole('button', { name: 'More diagram controls' }).click();
  await properties.click();
  const sidebar = block.locator('.md-dg-inspector:not([hidden])');
  await sidebar.waitFor();
  const [panel, drawing] = await Promise.all([sidebar.boundingBox(), c.boundingBox()]);
  assert.ok(panel && drawing && panel.y >= drawing.y + drawing.height - 2, 'Properties has its own space below the canvas');
  assert.ok(await step.evaluate(el => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }), 'Properties leaves the selected node clickable');
  await page.setViewportSize({ width: 1160, height: 750 });
  await page.waitForFunction(() => {
    const v = document.querySelector('.md-dg-canvas')?.getBoundingClientRect();
    const p = document.querySelector('.md-dg-inspector:not([hidden])')?.getBoundingClientRect();
    return v && p && v.right <= p.left + 2;
  });
  assert.equal(await step.textContent(), 'Release', 'Switching to the docked layout retains selection');
  assert.ok(await step.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }), 'Docked Properties leaves the selected step clickable');
  await c.press('Control+k');
  await command.fill('trace Release');
  await load(page, '# Edit audit\n\n' + fence(source.replace('Release', 'Publish')), 101);
  await command.waitFor({ state: 'hidden' });
  assert.equal((await messages(page, 'edit')).length, 0);
}

async function auditWordsJourney(page: Page) {
  await load(page, '# Start blank\n\n' + fence('flowchart TD'));
  const block = page.locator(blockSelector), c = canvas(block);
  const launch = block.getByRole('button', { name: 'Write the steps as text, one per line' });
  await launch.click();
  const words = block.getByRole('textbox', { name: 'Steps, one per line' });
  await words.fill('Draft step');
  await words.press('Escape');
  assert.ok(await focused(c));
  await launch.click();
  assert.equal(await words.inputValue(), 'Draft step');
  await load(page, '# Start blank\n\n' + fence('flowchart TD\nA --> B'), 101);
  await words.waitFor({ state: 'hidden' });
  await launch.waitFor({ state: 'hidden' });
  await load(page, '# Start blank\n\n' + fence('flowchart TD'), 102);
  await launch.waitFor();
  await launch.click();
  assert.equal(await words.inputValue(), 'Draft step');

  assert.equal((await messages(page, 'edit')).length, 0);
}

async function groupedDirectionJourney(page: Page) {
  const source = `flowchart TB
%% md-diagram-layout-v1 {"nodes":[["A",95,140],["B",95,220],["C",95,550],["D",95,630]],"bends":[["handoff",95,400]]}
  subgraph catalog["Reusable catalog"]
    A["Actuals"] --> B["Calibrate"]
  end
  subgraph verify["Verify changes"]
    C["Inspect"] --> D["Report"]
  end
  B handoff@--> C
  style catalog fill:#eee4f6,stroke:#744694
  style verify fill:#dcefe8,stroke:#366c4c`;
  await load(page, '# Grouped workflow\n\n' + fence(source));
  const block = page.locator(blockSelector);
  const horizontal = block.getByRole('button', { name: 'Left to right' });
  const vertical = block.getByRole('button', { name: 'Top to bottom' });
  const drawing = artwork(block);
  await drawing.waitFor();
  await horizontal.click();
  const changed = await editAt(page, 1);
  assert.ok(changed.includes(fence(source.replace('flowchart TB', 'flowchart LR').replace(/^%% md-diagram-layout-v1 .+\n/m, ''))));
  const groups = () => drawing.evaluate(svg => {
    const box = (selector: string) => svg.querySelector(selector)!.getBoundingClientRect();
    return {
      first: box('g.cluster[id$="catalog"] > rect').toJSON(),
      second: box('g.cluster[id$="verify"] > rect').toJSON(),
      a: box('g.node[id*="-A-"]').toJSON(),
      b: box('g.node[id*="-B-"]').toJSON(),
      c: box('g.node[id*="-C-"]').toJSON(),
      d: box('g.node[id*="-D-"]').toJSON(),
    };
  });
  await page.waitForFunction(() => {
    const first = document.querySelector('g.node[id*="-A-"]')?.getBoundingClientRect();
    const last = document.querySelector('g.node[id*="-D-"]')?.getBoundingClientRect();
    return first && last && last.left - first.left > 160;
  });
  const lr = await groups();
  assert.ok(lr.first.right < lr.second.left, 'Sibling groups must separate in the horizontal layout');
  assert.ok(lr.first.left < lr.a.left && lr.first.right > lr.b.right && lr.second.left < lr.c.left && lr.second.right > lr.d.right);
  await page.keyboard.press('Control+z');
  assert.ok((await editAt(page, 2)).includes(fence(source)), 'Undo restores direction, node positions and bends together');
  await vertical.click(); // TB and TD are equivalent.
  assert.equal((await messages(page, 'edit')).length, 2, 'The selected direction preserves manual layout');
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await editAt(page, 3), changed);
  await vertical.click();
  assert.match(await editAt(page, 4), /flowchart TD/);
  await page.waitForFunction(() => {
    const first = document.querySelector('g.cluster[id$="catalog"] > rect')?.getBoundingClientRect();
    const second = document.querySelector('g.cluster[id$="verify"] > rect')?.getBoundingClientRect();
    return first && second && first.bottom < second.top;
  });
}

async function arrangeJourney(page: Page, label: string) {
  const source = `flowchart TD
%% md-diagram-layout-v1 {"nodes":[["A",105,105],["B",230,200],["C",145,325],["D",500,325]],"bends":[["inside",168,144]]}
A["Read report"] inside@--> B["Check"]
B --> C["Summarize results"]
C --> D["Publish"]
%% Preserve this line`;
  await load(page, '# Arrange workflow\n\n' + fence(source));
  const block = page.locator(blockSelector);
  const drawing = artwork(block);
  await drawing.waitFor();
  const arrange = block.getByRole('button', { name: 'Arrange selection', exact: true });
  const more = block.getByRole('button', { name: 'More diagram controls' });
  const menu = async () => {
    if (!(await arrange.isVisible())) await more.click();
    await arrange.click();
    return block.getByRole('dialog', { name: 'Arrange selection' });
  };
  const a = shape(block, 'Read report'), b = shape(block, 'Check'), c = shape(block, 'Summarize results');
  await a.click();
  await b.click({ modifiers: ['Shift'] });
  await c.click({ modifiers: ['Shift'] });
  const toolbar = await block.locator('.md-dg-bar').boundingBox();
  assert.ok(toolbar && toolbar.height <= 42, 'Arrange shares the existing one-row toolbar');
  await (await menu()).getByRole('button', { name: 'Distribute vertically' }).click();
  const spaced = await editAt(page, 1);
  assert.match(spaced, /"B",230,215/);
  await (await menu()).getByRole('button', { name: 'Align left', exact: true }).click();
  assert.match(await editAt(page, 2), /%% Preserve this line/);
  const beforeGroup = await menu();
  await beforeGroup.getByRole('textbox', { name: 'Group name' }).fill('Review');
  await beforeGroup.getByRole('button', { name: 'Group selection' }).click();
  const grouped = await editAt(page, 3);
  assert.match(grouped, /subgraph review \["Review"\]/);
  assert.match(grouped, /A inside@--> B/);
  const title = drawing.locator('g.cluster[id$="review"] > .cluster-label');
  await title.waitFor();
  const frame = title.locator('..').locator(':scope > rect');
  const old = await frame.boundingBox();
  const from = await point(title);
  const first = await point(a);
  await drag(page, from, { x: from.x + 38, y: from.y + 25 }, async () => {
    const moved = await frame.boundingBox();
    const step = await point(a);
    assert.ok(old && moved && moved.x > old.x + 25 && moved.y > old.y + 15, 'The frame moves with the title');
    assert.ok(step.x > first.x + 25 && step.y > first.y + 15, 'Members move during the drag');
    const gap = (await title.boundingBox())!.y - moved.y;
    assert.ok(gap >= 4, 'The moved title retains an inset');
  });
  const dragged = await editAt(page, 4);
  assert.ok(!dragged.includes('"inside",168,144'), 'The internal manual bend moves with its steps');
  await a.waitFor();
  const zoomBefore = await block.locator('.md-dg-canvas').evaluate(element => element.querySelector('svg')?.style.width);
  await canvas(block).focus();
  await page.keyboard.press('Shift+Digit2');
  await page.waitForFunction(old => document.querySelector<SVGSVGElement>('.md-dg-canvas .md-preview-artwork > svg')?.style.width !== old, zoomBefore);
  assert.equal((await messages(page, 'edit')).length, 4, 'Fit selection is view-only');
  await page.keyboard.press('0');
  await a.click();
  const aligned = await point(a);
  await drag(page, aligned, { x: aligned.x + 3, y: aligned.y + 16 }, async () => {
    assert.ok(await block.locator('.md-dg-guides > i').count(), 'A nearby aligned edge attracts a snap guide');
    assert.ok(Math.abs((await point(a)).x - aligned.x) < 1, 'The guide snaps the moving edge into alignment');
    await page.keyboard.press('Escape');
  });
  assert.equal((await messages(page, 'edit')).length, 4, 'Canceling a snap drag is view-only');
  await block.getByRole('button', { name: 'Choose the symbol to add after Read report' }).click();
  const right = block.getByRole('button', { name: 'Add process right', exact: true });
  await right.focus();
  await block.locator('.md-dg-place-ghost').waitFor();
  await screenshots(page, `arrange-${label}`);
  assert.equal((await messages(page, 'edit')).length, 4, 'Previewing placement is view-only');
  await right.press('Enter');
  const placed = await editAt(page, 5);
  assert.match(placed, /A --> new_step/);
  assert.match(placed, /subgraph review \["Review"\][\s\S]+new_step\["New step"\]/);
}

async function clipboardJourney(page: Page) {
  await load(page, '# Clipboard\n\n' + fence(tall));
  const block = page.locator(blockSelector);
  await artwork(block).waitFor();
  await page.evaluate(() => {
    window.diagramPngs = [];
    Object.defineProperty(navigator.clipboard, 'write', { configurable: true, value: async (items: ClipboardItem[]) => {
      const blob = await items[0].getType('image/png');
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d')!;
      ctx.drawImage(bitmap, 0, 0);
      window.diagramPngs.push({ width: bitmap.width, height: bitmap.height, pixel: [...ctx.getImageData(0, 0, 1, 1).data] });
      bitmap.close();
    } });
  });
  const name = 'Copy diagram as image';
  await block.locator('.md-preview-actions').getByRole('button', { name }).press('Enter');
  await page.waitForFunction(() => window.diagramPngs.length === 1);
  const first = await page.evaluate(() => window.diagramPngs[0]);
  assert.ok(first.width > 250 && first.height > 1500, JSON.stringify(first));
  await block.getByRole('button', { name: 'Zoom diagram', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'Mermaid diagram' });
  await viewer.getByRole('button', { name: 'Preview in Light colours' }).click();
  await page.waitForFunction(() => document.querySelector('[data-palette="light"]')?.getAttribute('aria-pressed') === 'true');
  await viewer.getByRole('button', { name }).click();
  await viewer.getByText('Diagram copied as an image', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.diagramPngs[1].pixel), [255, 255, 255, 255]);
  await page.keyboard.press('Escape');
  await edit(block).click();
  const editorCopy = block.locator('.md-dg-bar').getByRole('button', { name });
  await editorCopy.click();
  await page.waitForFunction(() => window.diagramPngs.length === 3);
  assert.equal((await messages(page, 'edit')).length, 0);
}

async function modeJourney(page: Page, label: string) {
  const markdown = [
    '# Imported diagrams', '', ...Array.from({ length: 9 }, () => 'Before the workflow.\n'),
    fence(wide), '', '## Between the diagrams', '', fence(tall), '', '## After the diagrams', '',
    ...Array.from({ length: 9 }, () => 'After the workflow.\n'),
  ].join('\n');
  await load(page, markdown);
  const [first, second] = [0, 1].map(index => page.locator(blockSelector).nth(index));
  await artwork(first).waitFor();
  await artwork(second).waitFor();
  const outline = page.getByRole('navigation', { name: 'Outline' });
  const outlineToggle = page.getByRole('button', { name: 'Outline', exact: true });
  const widePane = page.viewportSize()?.width === 1380;
  await outlineToggle.waitFor();
  await outline.waitFor({ state: 'hidden' });
  await align(first);
  await page.waitForFunction(() => !document.body.hasAttribute('data-md-page-scrolling'));
  const surface = first.locator('.md-preview-surface');
  const previewFrame = await surface.boundingBox();
  assert.ok(previewFrame);
  const center = await first.evaluate(block => {
    const x = (element: Element) => {
      const { left, width } = element.getBoundingClientRect();
      return left + width / 2;
    };
    return {
      diagram: x(block.querySelector('.md-preview-artwork > svg')!),
      surface: x(block.querySelector('.md-preview-surface')!),
      pane: document.documentElement.clientWidth / 2,
    };
  });
  assert.ok(Math.abs(center.diagram - center.pane) < 1);
  assert.ok(Math.abs(center.surface - center.pane) < 1);
  const before = await geometry(first);
  const initial = await artwork(first).elementHandle();
  const actions = first.locator('.md-preview-actions');
  const opacity = (expected: string) => page.waitForFunction(({ blockSelector, expected }) =>
    getComputedStyle(document.querySelector(blockSelector + ' .md-preview-actions')!).opacity === expected,
  { blockSelector, expected });
  try {
    await opacity('0');
    await artwork(first).hover();
    await opacity('1');
    const toolbarBox = (await actions.boundingBox())!;
    const paneWidth = page.viewportSize()!.width;
    const lastTool = (await first.getByRole('button', { name: 'Zoom diagram' }).boundingBox())!;
    assert.ok(Math.abs(toolbarBox.x + toolbarBox.width - lastTool.x - lastTool.width) <= 5, 'Preview tools share one compact cluster');
    assert.ok(lastTool.x + lastTool.width <= paneWidth - 12, 'The right margin keeps preview tools inside the pane');
    const documentEdge = await first.evaluate(block => block.closest('.ProseMirror')!.getBoundingClientRect().right);
    assert.ok(toolbarBox.x + toolbarBox.width >= documentEdge - 1, 'Preview tools reach the reading pane’s right margin');
    for (const [control, title] of [
      [source(first), 'Show the markdown of this document beside, at this diagram'],
      [edit(first), 'Edit diagram'],
      [first.getByRole('button', { name: 'Zoom diagram' }), 'Zoom diagram'],
    ] as const) {
      assert.equal(await control.getAttribute('title'), title);
      assert.equal(await control.locator('svg[aria-hidden="true"]').count(), 1);
    }
    if (label === '1380-light') await screenshots(page, 'diagram-actions');
    if (widePane) {
      await outlineToggle.click();
      await outline.waitFor();
      await artwork(first).hover();
      await opacity('0');
    }
    await page.mouse.move(0, 0);
    await opacity('0');
    await source(first).focus();
    assert.equal(await actions.evaluate(element => getComputedStyle(element).opacity), '1');
    await edit(first).focus();
    await initial.evaluate(svg => {
      const origin = svg.getBoundingClientRect();
      let frames = 0;
      const check = () => {
        const current = svg.getBoundingClientRect();
        const stable = svg.isConnected && ['x', 'y', 'width', 'height'].every(key => {
          const axis = key as 'x' | 'y' | 'width' | 'height';
          return Math.abs(current[axis] - origin[axis]) < 1;
        });
        if (!stable) svg.setAttribute('data-test-shift', 'true');
        if (++frames < 6) requestAnimationFrame(check);
        else svg.setAttribute('data-test-sampled', 'true');
      };
      requestAnimationFrame(check);
    });
    await page.keyboard.press('Enter');
    await canvas(first).waitFor();
    await first.locator('svg[data-test-sampled]').waitFor({ state: 'attached' });
    assert.equal(await initial.getAttribute('data-test-shift'), null, 'No intervening frame shifts the drawing');
    assert.equal(await focused(canvas(first)), true, 'Keyboard opens and focuses visual editing');
    assert.equal(await canvas(first).evaluate(el => getComputedStyle(el).outlineStyle), 'none');
    assert.equal(await first.locator('.md-dg-bar').evaluate(el => getComputedStyle(el, '::after').borderBottomWidth), '2px');
    assert.equal(await initial.evaluate(svg => svg.isConnected), true, 'Editing keeps the original SVG');
    assert.deepEqual(await geometry(first), before, 'Entry preserves the drawing and scroll');
    const toolbar = await first.locator('.md-dg-bar').boundingBox();
    assert.ok(toolbar);
    assert.ok(Math.abs(toolbar.x + toolbar.width / 2 - center.pane) < 1);
    const editFrame = await surface.boundingBox();
    assert.ok(editFrame);
    if (widePane) assert.ok(editFrame.width > previewFrame.width + 200, 'Editing reclaims the sidebar width');
    await outline.waitFor({ state: 'hidden' });
    await outlineToggle.focus();
    await page.keyboard.press('Enter');
    await outline.waitFor();
    assert.ok(await outline.evaluate(element => element.classList.contains('md-outline-pop')));
    assert.deepEqual(await surface.boundingBox(), editFrame, 'The Outline popover leaves the editing frame in place');
    await page.keyboard.press('Escape');
    await outline.waitFor({ state: 'hidden' });
    assert.equal(await focused(outlineToggle), true);
    await canvas(first).focus();

    await page.keyboard.press('ArrowDown');
    assert.deepEqual(await geometry(first), before, 'Selection preserves the drawing and scroll');
    if (widePane) {
      const [drawing, inspector] = await Promise.all([
        artwork(first).boundingBox(),
        first.locator('.md-dg-inspector').boundingBox(),
      ]);
      assert.ok(drawing && inspector, 'The selected diagram has a visible inspector');
      assert.ok(inspector.y >= drawing.y + drawing.height, 'The inspector sits below a short diagram when space allows');
    }
    await screenshots(page, 'selected-' + label);
    await page.keyboard.press('Tab');
    assert.equal(await focused(canvas(first)), false, 'Tab navigates to the next control');
    await save(page);
    assert.equal((await messages(page, 'edit')).length, 0, 'Mode, selection and Tab do not write');

    await canvas(first).focus();
    await page.keyboard.press('Escape');
    await canvas(first).waitFor();
    await page.keyboard.press('Escape');
    await canvas(first).waitFor({ state: 'detached' });
    assert.equal(await focused(edit(first)), true, 'Escape returns focus to Edit diagram');
    assert.deepEqual(await geometry(first), before, 'Exit preserves the drawing and scroll');
    assert.equal(await initial.evaluate(svg => svg.isConnected), true, 'Exit retains the original SVG');
    if (widePane) {
      await outline.waitFor({ state: 'hidden' });
      await outlineToggle.click();
      await outline.waitFor();
      assert.equal(await outline.evaluate(element => element.classList.contains('md-outline-pop')), false);
      await outline.getByRole('button', { name: 'Hide outline' }).click();

      const viewport = first.locator('.md-mermaid-render');
      await viewport.focus();
      for (let step = 0; step < 6; step++) await page.keyboard.press('=');
      const pan = await viewport.evaluate(element => {
        element.scrollLeft = 240;
        return element.scrollLeft;
      });
      assert.ok(pan > 100, 'The diagram is zoomed and panned');
      const zoomed = await geometry(first);
      await edit(first).focus();
      await page.keyboard.press('Enter');
      assert.deepEqual(await geometry(first), zoomed, 'The wider frame preserves zoomed and panned artwork');
      await canvas(first).focus();
      await page.keyboard.press('Escape');
      assert.deepEqual(await geometry(first), zoomed, 'Closing the frame preserves zoomed and panned artwork');
      await viewport.focus();
      await page.keyboard.press('0');
    }

    await edit(first).click();
    await align(second);
    await edit(second).click();
    assert.equal(await page.locator(activeSelector).count(), 1, 'An editor opens one visual session at a time');
    assert.equal(await focused(canvas(second)), true, 'The newly opened editor owns focus');
    await shape(second, /^Step1$/).click();
    await second.getByRole('textbox', { name: 'Label', exact: true }).click();
    assert.equal(await focused(second.getByRole('textbox', { name: 'Label', exact: true })), true, 'Tall diagram inspector is reachable');
    await screenshots(page, 'tall-inspector-' + label);
    await align(second, -200);
    await page.waitForFunction(({ activeSelector, artworkSelector }) => {
      const active = document.querySelector(activeSelector)!;
      const box = active.querySelector(artworkSelector)!.getBoundingClientRect();
      const button = active.querySelector('.md-dg-primary')!.getBoundingClientRect();
      return box.top < 0 && box.bottom > 90 && button.top >= 0 && button.bottom <= 120;
    }, { activeSelector, artworkSelector });
    const scrolled = await geometry(second);
    await done(second).click();
    assert.deepEqual(await geometry(second), scrolled, 'Done via the pinned toolbar preserves the scrolled drawing');
    await save(page);
    assert.equal((await messages(page, 'edit')).length, 0, 'Switching instances and Done do not write');
  } finally {
    await initial.dispose();
  }
}

async function point(locator: Locator) {
  const box = await locator.boundingBox();
  assert.ok(box, 'Expected a rendered control');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page: Page, start: Point, end: Point, whileDragging?: () => Promise<void>) {
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  try {
    await page.mouse.move(end.x, end.y, { steps: 8 });
    if (whileDragging) await whileDragging();
  } finally {
    await page.mouse.up();
  }
}

async function selectConnector(page: Page, edge: Locator) {
  const at = await edge.evaluate(path => {
    const line = path as SVGPathElement;
    const point = line.getPointAtLength(line.getTotalLength() / 2).matrixTransform(line.getScreenCTM()!);
    return { x: point.x, y: point.y };
  });
  await page.mouse.click(at.x, at.y);
}

async function insertTemplate(page: Page, name: string, query: string) {
  await page.locator('.ProseMirror').focus();
  await page.keyboard.type('/' + query);
  await page.getByRole('listbox', { name: 'Insert block' })
    .getByRole('option').filter({ has: page.getByText(name, { exact: true }) }).click();
}

async function creationJourney(page: Page) {
  await load(page, '');
  await insertTemplate(page, 'Diagram', 'diagram');
  const block = page.locator(blockSelector);
  await shape(block, /^First step$/).waitFor();
  const created = await editAt(page, 1);
  assert.match(created, /flowchart TD[\s\S]+First step/);

  await canvas(block).focus();
  await page.keyboard.press('F2');
  await rename(block).fill('Cancelled name');
  await page.keyboard.press('Escape');
  await rename(block).waitFor({ state: 'detached' });
  await save(page);
  assert.equal((await messages(page, 'edit')).length, 1, 'Escape cancels the rename');

  await canvas(block).focus();
  await page.keyboard.press('a');
  await rename(block).waitFor();
  const added = await editAt(page, 2);
  assert.match(added, /New step/);
  await rename(block).fill('Ship release');
  await save(page);
  const named = await editAt(page, 3);
  const saveEvents = await messages(page, 'edit', 'saveDocument');
  assert.deepEqual(saveEvents.slice(-2).map(message => message.type), ['edit', 'saveDocument'], 'Save flushes the active rename before notifying VS Code');
  assert.equal(named, added.replace('New step', 'Ship release'), 'Rename edits only the intended label');
  await shape(block, /^Ship release$/).waitFor();

  const firstEdgeCount = await edges(block).count();
  await shape(block, /^Ship release$/).click();
  await canvas(block).focus();
  await page.keyboard.press('c');
  await shape(block, /^End$/).click();
  await editAt(page, 4);
  await page.waitForFunction(({ count, selector }) => document.querySelectorAll(selector).length === count, {
    count: firstEdgeCount + 1, selector: blockSelector + ' ' + artworkSelector + ' path.flowchart-link',
  });

  await selectConnector(page, edges(block).first());
  const grip = block.locator('[data-diagram-grip="bend"]');
  await grip.waitFor();
  const bend = await point(grip);
  await drag(page, bend, { x: bend.x + 30, y: bend.y + 30 });
  const bent = await editAt(page, 5);

  const node = shape(block, /^First step$/);
  const start = await point(node);
  let released: Point | undefined;
  await drag(page, start, { x: start.x + 12, y: start.y + 20 }, async () => {
    released = await point(node);
    assert.ok(Math.hypot(released.x - start.x, released.y - start.y) >= 8, 'The node tracks the pointer before release');
  });
  const moved = await editAt(page, 6);
  const committed = await point(node);
  assert.ok(released);
  assert.ok(Math.hypot(committed.x - released.x, committed.y - released.y) <= 2, 'Release keeps the dragged node in place when it fits');

  await canvas(block).focus();
  await page.keyboard.press('Control+z');
  assert.equal(await editAt(page, 7), bent, 'One undo restores the complete previous Markdown');
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await editAt(page, 8), moved, 'Redo restores the exact edit');
  await done(block).click();
  await edit(block).click();
  await shape(block, /^Ship release$/).waitFor();
  await done(block).click();
  await save(page);
  assert.equal((await messages(page, 'edit')).length, 8, 'Done and reopen preserve the saved edit');
}

async function replaceInSource(page: Page, block: Locator, oldText: string, newText: string) {
  await block.locator('pre > code').evaluate((code, oldText) => {
    const start = (code.textContent ?? '').indexOf(oldText);
    if (start < 0) throw new Error('Could not locate source text ' + oldText);
    const end = start + oldText.length;
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let anchor: Node | undefined;
    let anchorOffset = 0;
    let text: Node | null;
    while ((text = walker.nextNode())) {
      const next = offset + (text as Text).length;
      if (!anchor && start < next) {
        anchor = text;
        anchorOffset = start - offset;
      }
      if (anchor && end <= next) {
        document.getSelection()!.setBaseAndExtent(anchor, anchorOffset, text, end - offset);
        return;
      }
      offset = next;
    }
    throw new Error('Could not select source text ' + oldText);
  }, oldText);
  await page.keyboard.insertText(newText);
}

// The page never edits a block's markdown (user, 2026-11-25): Source opens the document source beside, the fix arrives
// from there as a host update, and the block keeps its last good drawing in between.
async function recoveryJourney(page: Page) {
  const broken = 'flowchart LR\n  Alpha --> Beta\n  broken[';
  const fixed = 'flowchart LR\n  Alpha --> Beta\n  broken["Recovered"]';
  const markdown = ['# Mixed diagrams', fence(broken), ...otherKinds.map(fence), 'Tail text.'].join('\n\n') + '\n';
  await load(page, markdown);
  const blocks = page.locator(blockSelector);
  const block = blocks.first();
  await block.locator('.md-preview-msg:not([hidden])').waitFor();
  assert.equal(await source(block).isVisible(), true, 'Invalid first render offers Source');
  await source(block).click();
  await page.waitForFunction(() => window.diagramJourneyMessages.some((m) => m.type === 'showSource'));
  assert.equal(await block.evaluate((b) => b.classList.contains('editing')), false, 'Source never opens the block in the page');
  await load(page, markdown.replace(broken, fixed), 101); // fixed in the document source
  await shape(block, /^Recovered$/).waitFor();
  const lastGood = await artwork(block).elementHandle();
  try {
    await load(page, markdown, 102); // broken again
    await block.locator('.md-preview-stale-label:not([hidden])').waitFor();
    assert.equal(await lastGood.evaluate(svg => svg.isConnected), true, 'A parse failure keeps the last good SVG in place');
    await screenshots(page, 'source-recovery');
    await load(page, markdown.replace(broken, fixed), 103);
    await block.locator('.md-preview-stale-label').waitFor({ state: 'hidden' });
    for (let i = 0; i <= otherKinds.length; i++) await artwork(blocks.nth(i)).waitFor();
    assert.equal((await messages(page, 'edit')).length, 0, 'Viewing and recovering a mixed document never writes');
  } finally {
    await lastGood.dispose();
  }
}

async function sourceStarterJourney(page: Page) {
  await load(page, '');
  await insertTemplate(page, 'Diagram: Sequence', 'sequence');
  const block = page.locator(blockSelector);
  await artwork(block).waitFor();
  assert.equal(await canvas(block).count(), 0, 'The sequence starter has no visual editor');
  assert.equal(await block.evaluate((b) => b.classList.contains('editing')), false, 'The starter is not opened inside the page');
  await page.waitForFunction(() => window.diagramJourneyMessages.some((m) => m.type === 'showSource'));
  assert.match(await editAt(page, 1), /sequenceDiagram/);
  await save(page);
  assert.equal((await messages(page, 'edit')).length, 1, 'The entire starter is one insertion');
}

async function main() {
  const only = process.env.MD_MERMAID_CASE;
  assert.ok(!only || ['modes', 'handoff', 'designer', 'appearance', 'groups', 'direction', 'arrange', 'navigation', 'placement', 'audit-fixes', 'clipboard', 'creation', 'recovery'].includes(only), 'Unknown MD_MERMAID_CASE');
  const browser = await chromium.launch({ executablePath: chromiumPath, headless: true });
  try {
    if (!only || only === 'modes') {
      for (const width of [650, 1380]) {
        for (const theme of ['light', 'dark']) {
          await withPage(browser, { width, theme }, page => modeJourney(page, `${width}-${theme}`));
          console.log(`PASS modes, selection, geometry and focus at ${width}px in ${theme}`);
        }
      }
    }
    if (!only || only === 'handoff') {
      for (const [width, theme] of [[650, 'light'], [1380, 'dark']] as const) {
        await withPage(browser, { width, theme, diagram: true, cold: true }, tabHandoffJourney);
        await withPage(browser, { width, theme, diagram: true, cold: true }, invalidTabHandoffJourney);
        console.log(`PASS cold diagram tab, stable Source and Done handoff at ${width}px in ${theme}`);
      }
    }
    if (!only || only === 'designer') {
      for (const width of [650, 1380]) {
        for (const theme of ['light', 'dark']) {
          await withPage(browser, { width, theme, diagram: true }, page => designerJourney(page, `${width}-${theme}`));
          console.log(`PASS diagram tab toolbar, source, rename, save and close at ${width}px in ${theme}`);
        }
      }
    }
    if (!only || only === 'appearance') {
      for (const theme of ['light', 'dark']) {
        await withPage(browser, { theme }, page => appearanceJourney(page, theme));
        console.log(`PASS appearance, authored styles and live designer switching in ${theme}`);
      }
    }
    if (!only || only === 'groups') {
      for (const theme of ['light', 'dark']) {
        await withPage(browser, { theme }, page => groupJourney(page, theme));
        console.log(`PASS group title contrast, authored styles, nesting and background edits in ${theme}`);
      }
    }
    if (!only || only === 'direction') {
      await withPage(browser, { diagram: true }, groupedDirectionJourney);
      console.log('PASS grouped direction switches, saved bends and positions, undo and redo');
    }
    if (!only || only === 'arrange') {
      for (const [width, theme] of [[650, 'dark'], [1380, 'light']] as const) {
        await withPage(browser, { width, theme, diagram: true }, page => arrangeJourney(page, theme));
        console.log(`PASS selection arrangement, group drag, fit and placement in ${theme}`);
      }
    }
    if (!only || only === 'placement') {
      for (const [width, theme] of [[320, 'dark'], [850, 'light'], [1380, 'dark']] as const) {
        await withPage(browser, { width, theme }, page => placementJourney(page, `${width}-${theme}`));
        console.log(`PASS preview controls keep clear of artwork across view settings at ${width}px in ${theme}`);
      }
    }
    if (!only || only === 'audit-fixes') {
      for (const theme of ['light', 'dark']) {
        await withPage(browser, { width: 1380, theme }, auditFixesJourney);
        await withPage(browser, { width: 1380, theme }, responsiveFocusJourney);
        await withPage(browser, { width: 650, theme, diagram: true }, auditEditorFixesJourney);
        await withPage(browser, { width: 650, theme, diagram: true }, auditWordsJourney);
        console.log(`PASS narrow controls, focus, zoom readout, Properties and words recovery in ${theme}`);
      }
    }
    if (!only || only === 'navigation') {
      await withPage(browser, { theme: 'dark' }, page => tallNavigation(page, false));
      await withPage(browser, { theme: 'dark', diagram: true }, page => tallNavigation(page, true));
      console.log('PASS tall preview Edit, scroll minimap, quick-add position and inspector panning');
    }
    if (!only || only === 'clipboard') {
      await withPage(browser, { theme: 'dark' }, clipboardJourney);
      console.log('PASS full diagram PNG from preview, Zoom and editor');
    }
    if (!only || only === 'creation') {
      await withPage(browser, {}, creationJourney);
      await withPage(browser, {}, sourceStarterJourney);
      console.log('PASS blank → flowchart, rename, connect, bend, drag, save, undo/redo, reopen');
      console.log('PASS blank → sequence starter, opened in the document source, one insertion');
    }
    if (!only || only === 'recovery') {
      await withPage(browser, {}, recoveryJourney);
      console.log('PASS invalid diagram: Source opens the document, last good drawing kept, recovery never writes');
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
