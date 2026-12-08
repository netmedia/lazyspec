// The 1:1 parity check: the Markdown preview and the diagram canvas draw each Guide flowchart with the geometry of the published image.
// Reference: test/fixtures/diagram-parity/guide.json (the Guide renderer's geometry, `php scripts/export-mermaid-geometry.php --out=…` in
// netmedia26web). Contract and comparison: src/shared/diagramContract.ts; reading the drawn SVG: src/webview/preview/flowGeometry.ts.
// From extension/: npm run build, then node test/development/diagramParity.mts   (exit 0 pass, 1 differences, each named on one line)
// Article image only (the canvas has no phone form). Charts with `%% md-layout` lines are also checked override by override against the
// same surface's drawing of the chart without them. MD_CHROMIUM overrides the Chrome executable; MD_PARITY_JSON writes the raw geometry.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { checkOverrides, compareGeometry, corners, readOverrides, type FlowGeometry } from '../../src/shared/diagramContract.ts';
import { readSvgGeometry, type RawGeometry } from '../../src/webview/preview/flowGeometry.ts';

type Chart = { name: string; source: string; overridesOf?: string; article: FlowGeometry & { unsupported?: string } };
const extension = resolve(import.meta.dirname, '../..');
const golden = JSON.parse(readFileSync(join(extension, 'test/fixtures/diagram-parity/guide.json'), 'utf8')) as { renderer: string; charts: Chart[] };
const chromiumPath = process.env.MD_CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const finish = (raw: RawGeometry): FlowGeometry => ({ ...raw, edges: raw.edges.map((e) => ({ from: e.from, to: e.to, points: corners(e.points) })) });

async function surfaces(page: Page, source: string): Promise<{ preview: FlowGeometry; canvas: FlowGeometry | string }> {
  await page.evaluate((data) => window.dispatchEvent(new MessageEvent('message', { data })), {
    type: 'update', markdown: '# Parity\n\n```mermaid\n' + source + '\n```\n', version: Date.now() % 1e6,
  });
  const block = page.locator('.md-mermaid-block').first();
  const art = block.locator('.md-preview-artwork > svg');
  await art.locator('g.node').first().waitFor();
  await page.waitForTimeout(400); // the editorial pass and fonts settle
  const preview = finish(await art.evaluate(readSvgGeometry as (svg: SVGSVGElement) => RawGeometry));
  const edit = block.getByRole('button', { name: 'Edit diagram', exact: true });
  if (!(await edit.count())) return { preview, canvas: 'no Edit diagram button' };
  await edit.click();
  const svg = block.locator('.md-dg-canvas svg:has(g.node)').first();
  try { await svg.locator('g.node').first().waitFor({ timeout: 8000 }); } catch { return { preview, canvas: 'the canvas did not open' }; }
  await page.waitForTimeout(400);
  const canvas = finish(await svg.evaluate(readSvgGeometry as (svg: SVGSVGElement) => RawGeometry));
  await block.getByRole('button', { name: 'Done editing the diagram', exact: true }).click().catch(() => {});
  return { preview, canvas };
}

const browser = await chromium.launch({ executablePath: chromiumPath, headless: true });
const failures: string[] = [];
const dump: Record<string, unknown> = {};
try {
  const page = await browser.newPage({ viewport: { width: 1380, height: 1000 } });
  page.setDefaultTimeout(10_000);
  const url = pathToFileURL(join(extension, 'src/webview/dev.html'));
  url.search = 'clean';
  await page.goto(url.href);
  await page.locator('.ProseMirror h1').first().waitFor();
  // The Guide host: editorial diagrams, Inter as on the Guide page.
  await page.evaluate((fonts) => {
    document.body.dataset.mermaidTheme = 'editorial';
    const style = document.createElement('style');
    style.textContent = `@font-face{font-family:Inter;font-weight:100 900;src:url(${fonts}/inter-latin-wght-normal.woff2) format('woff2')}`;
    document.head.append(style);
    return Promise.all(['400', '600', '700'].map((w) => document.fonts.load(w + ' 14px Inter')));
  }, pathToFileURL(join(extension, 'dist/fonts')).href);
  const drawn = new Map<string, { preview: FlowGeometry; canvas: FlowGeometry | string }>();
  for (const chart of golden.charts) {
    const label = chart.name;
    if (chart.article.unsupported) { failures.push(`${label}: the Guide does not draw it (${chart.article.unsupported})`); continue; }
    const got = await surfaces(page, chart.source);
    drawn.set(chart.name, got);
    dump[chart.name] = got;
    for (const d of compareGeometry(chart.article, got.preview)) failures.push(`${label} · preview: ${d}`);
    if (typeof got.canvas === 'string') failures.push(`${label} · canvas: ${got.canvas}`);
    else for (const d of compareGeometry(chart.article, got.canvas)) failures.push(`${label} · canvas: ${d}`);
    if (!chart.overridesOf) continue;
    // each override must show on every surface, measured against that surface's drawing of the chart without overrides
    const o = readOverrides(chart.source);
    const base = golden.charts.find((c) => c.name === chart.overridesOf)!;
    const plain = drawn.get(chart.overridesOf);
    for (const d of checkOverrides(base.article, chart.article, o)) failures.push(`${label} · Guide image: ${d}`);
    if (plain) for (const d of checkOverrides(plain.preview, got.preview, o)) failures.push(`${label} · preview: ${d}`);
    if (plain && typeof plain.canvas !== 'string' && typeof got.canvas !== 'string') {
      for (const d of checkOverrides(plain.canvas, got.canvas, o)) failures.push(`${label} · canvas: ${d}`);
    }
  }
} finally {
  await browser.close();
}
if (process.env.MD_PARITY_JSON) writeFileSync(process.env.MD_PARITY_JSON, JSON.stringify(dump, null, 1));
if (failures.length) {
  console.error(`FAIL: ${failures.length} differences from the Guide image (renderer ${golden.renderer}, within 1 px)\n` + failures.join('\n'));
  process.exit(1);
}
console.log(`PASS: preview and canvas match the Guide image (renderer ${golden.renderer}) for ${golden.charts.length} charts`);
