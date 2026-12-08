import { DEFAULT_SETTINGS, type DiagramStyle, PAGE_WIDTH_PRESETS } from '../../src/protocol.ts';
import { fence, tall } from './mermaidFixtures.mts';
import { artwork, blockSelector, canvas, done, edit, editAt, load, messages, screenshots } from './mermaidJourneySupport.mts';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

export async function appearanceJourney(page: Page, theme: string) {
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
      { ...DEFAULT_SETTINGS, colors: 'github', diagramEditor: 'inline', diagramStyle });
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

export async function groupJourney(page: Page, theme: string) {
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

export async function placementJourney(page: Page, label: string) {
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

export async function clipboardJourney(page: Page) {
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
