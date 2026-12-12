// Verify the rebuilt webview's Mermaid labels and palettes in Reading Mode and the document editor.
// Run npm run build, then node test/development/mermaidThemeJourney.mts. MD_CHROMIUM overrides Chrome.
import assert from 'node:assert/strict';
import { chromium, type Page } from 'playwright-core';
import { DEFAULT_SETTINGS } from '../../src/protocol.ts';
import { fence, otherKinds, wide } from './mermaidFixtures.mts';

const sources = [wide, ...otherKinds];
const markdown = sources.map(fence).join('\n\n');
const blockSelector = '.md-mermaid-block';
const executablePath = process.env.MD_CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const nodeNames: Record<string, string[]> = {
  'stateDiagram-v2': ['payment_verification', 'awaiting_manual_payment'],
  classDiagram: ['CharterReservationPaymentVerification'],
  erDiagram: ['RESERVATION_PAYMENT_VERIFICATION'],
};

function contrastRatio(foreground: string, background: string) {
  function luminance(rgb: string) {
    const channels = rgb.match(/[\d.]+/g)?.slice(0, 3).map(n => Number(n) / 255);
    assert.ok(channels?.length === 3, 'Expected a computed sRGB colour, got ' + rgb);
    return channels.reduce((sum, c, i) => sum + [0.2126, 0.7152, 0.0722][i] *
      (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), 0);
  }
  const [a, b] = [foreground, background].map(luminance).sort((a, b) => b - a);
  return (a + 0.05) / (b + 0.05);
}

async function checkViewerTheme(page: Page, index: number) {
  const block = page.locator(blockSelector).nth(index);
  await block.hover();
  await block.getByRole('button', { name: 'Zoom diagram', exact: true }).click();
  const viewer = page.getByRole('dialog', { name: 'Mermaid diagram' });
  const diagram = viewer.locator('.md-diagram-artwork svg');
  await diagram.waitFor();
  const original = await diagram.getAttribute('data-md-background');
  assert.ok(original, 'Auto viewer exposes the current paper colour');
  await page.locator('#theme').evaluate(button => (button as HTMLButtonElement).click());
  await page.waitForFunction(({ index, original }) => {
    const inline = document.querySelectorAll('.md-mermaid-block')[index]?.querySelector('.md-preview-artwork svg');
    const clone = document.querySelector('.md-diagram-artwork')?.shadowRoot?.querySelector('svg');
    const paper = inline?.getAttribute('data-md-background');
    return paper && paper !== original && clone?.getAttribute('data-md-background') === paper;
  }, { index, original }, { timeout: 15000 });
  await viewer.getByRole('button', { name: 'Close diagram' }).click();
}

async function readDiagram(page: Page, index: number, kind: string) {
  const block = page.locator(blockSelector).nth(index);
  await block.scrollIntoViewIfNeeded();
  const drawing = block.locator('.md-preview-artwork > svg');
  await block.locator('.md-preview-artwork > svg, .md-preview-msg:not([hidden]):not([data-pending])').first().waitFor();
  assert.equal(await drawing.count(), 1, kind + ': ' + await block.locator('.md-preview-msg').textContent());
  const snapshot = await drawing.evaluate((svg, { kind, names }) => {
    const probe = document.createElement('span');
    probe.style.fontFamily = 'var(--sans)';
    document.body.append(probe);
    const sans = getComputedStyle(probe).fontFamily;
    probe.remove();
    const labels = [...svg.querySelectorAll('text, tspan, foreignObject span, foreignObject p')]
      .filter(el => el.textContent?.trim() && el.getBoundingClientRect().width > 0);
    const families = labels.map(el => getComputedStyle(el).fontFamily);
    const colors = labels.map(el => el instanceof SVGElement ? getComputedStyle(el).fill : getComputedStyle(el).color);
    let contrast;
    if (kind === 'C4Context' || kind === 'stateDiagram-v2') {
      const c4 = kind === 'C4Context';
      const scope = svg.querySelector(c4 ? '.c4-shape' : '.edgeLabel');
      const text = scope?.querySelector(c4 ? '.c4-name text tspan tspan' : 'text');
      const rect = scope?.querySelector(c4 ? '.basic rect[style], rect.label-container[style], .basic path[style], .basic circle[style]' : 'rect');
      if (text && rect) contrast = [getComputedStyle(text).fill, getComputedStyle(rect).fill];
    }
    return {
      contrast,
      nodeLines: names.map(name => {
        const label = labels.find(el => el.tagName === 'text' && el.textContent === name);
        return Array.from(label?.querySelectorAll(':scope > tspan') ?? [], line => line.textContent ?? '');
      }),
      labelCount: labels.length,
      otherFonts: [...new Set(families.filter(font => !/\bInter\b/i.test(font) && font !== sans))],
      labelColors: [...new Set(colors)].sort(),
      width: (svg as SVGSVGElement).viewBox.baseVal.width,
      height: (svg as SVGSVGElement).viewBox.baseVal.height,
    };
  }, { kind, names: nodeNames[kind] ?? [] });
  snapshot.nodeLines.forEach((lines, i) => {
    const name = nodeNames[kind][i];
    assert.equal(lines.join(''), name, kind + ' renders the complete node name');
    lines.slice(1).forEach((line, j) => assert.ok(
      /[ _-]$/.test(lines[j]) || /^[ _-]/.test(line), name + ' breaks inside a word: ' + lines.join(' / '),
    ));
  });
  assert.ok(snapshot.labelCount && snapshot.width > 0 && snapshot.height > 0, kind + ' has labels and a viewBox');
  assert.deepEqual(snapshot.otherFonts, [], kind + ' uses the document sans font');
  assert.equal(await block.getByRole('button', { name: 'Zoom diagram', exact: true }).count(), 1, kind + ' offers zoom');
  if (kind === 'C4Context' || kind === 'stateDiagram-v2') {
    assert.ok(snapshot.contrast, kind + ' has a labelled shape');
    const [ink, fill] = snapshot.contrast;
    assert.ok(contrastRatio(ink, fill) >= 4.5, kind + ' label contrast: ' + [ink, fill].join(' on '));
  }
  return snapshot.labelColors;
}

async function readDiagrams(page: Page, errors: Set<string>) {
  const colors: string[][] = [];
  for (const [index, source] of sources.entries()) {
    const kind = source.split(/\s/)[0];
    try {
      colors.push(await readDiagram(page, index, kind));
    } catch (error) {
      errors.add(kind + ': ' + (error instanceof Error ? error.message : String(error)));
      colors.push([]);
    }
  }
  return colors;
}

const browser = await chromium.launch({ executablePath });
try {
  const errors = new Set<string>();
  const palettes: string[][][] = [];
  for (const theme of ['light', 'dark']) {
    const page = await browser.newPage();
    try {
      page.setDefaultTimeout(15000);
      const url = new URL('../../src/webview/dev.html', import.meta.url);
      url.search = new URLSearchParams({ clean: '', edit: '', theme }).toString();
      await page.goto(url.href);
      await page.locator('.ProseMirror h1').first().waitFor();
      await page.evaluate(settings => window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'settings', settings },
      })), { ...DEFAULT_SETTINGS, readingMode: false });
      await page.evaluate(markdown => window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'update', markdown, version: 100 },
      })), markdown);
      const edit = await readDiagrams(page, errors);
      await page.evaluate(settings => window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'settings', settings },
      })), { ...DEFAULT_SETTINGS, readingMode: true });
      await page.locator('body.md-reading').waitFor();
      assert.deepEqual(await readDiagrams(page, errors), edit, 'Reading Mode preserves the ' + theme + ' label palette');
      palettes.push(edit);
      await checkViewerTheme(page, sources.findIndex(s => s.startsWith('stateDiagram-v2')));
    } finally {
      await page.close();
    }
  }
  assert.deepEqual([...errors], [], 'All fixtures render with the screen palette');
  sources.forEach((source, i) => assert.notDeepEqual(palettes[0][i], palettes[1][i], source.split(/\s/)[0] + ' adapts its labels to the theme'));
  console.log('PASS ' + sources.length + ' diagram types in light and dark, reading and editing');
} finally {
  await browser.close();
}
