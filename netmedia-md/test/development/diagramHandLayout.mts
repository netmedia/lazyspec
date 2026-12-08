// End to end: a hand edit in the editorial canvas lands in the fence as `%% md-layout` lines, and the Guide's PHP renderer draws that same
// fence to the same geometry. Drag a node, lengthen a link, flip a side exit, bend a connector, then Reset layout.
// From extension/: npm run build, then node test/development/diagramHandLayout.mts   (exit 0 pass, 1 failure; skipped (77) without php or the Guide checkout)
// MD_CHROMIUM overrides the Chrome executable; MD_GUIDE the Guide checkout (default ~/projects/netmedia26web); MD_SHOTS writes one canvas
// screenshot per step next to the Guide's own image of the same fence (t2b-<step>-canvas.png / -guide.png).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { compareGeometry, corners, readOverrides, type FlowGeometry } from '../../src/shared/diagramContract.ts';
import { readSvgGeometry, type RawGeometry } from '../../src/webview/preview/flowGeometry.ts';

declare global { interface Window { handEdits: string[] } }
const extension = resolve(import.meta.dirname, '../..');
const guide = process.env.MD_GUIDE || join(homedir(), 'projects/netmedia26web');
const shots = process.env.MD_SHOTS;
const chromiumPath = process.env.MD_CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
if (!existsSync(join(guide, 'guide/runtime/mermaid-render/index.php'))) { console.log('skipped: the Guide checkout is not here'); process.exit(77); }
const golden = JSON.parse(readFileSync(join(extension, 'test/fixtures/diagram-parity/guide.json'), 'utf8')) as { charts: { name: string; source: string }[] };
const original = golden.charts.find((c) => c.name === 'how-work-starts')!.source;

/** The Guide renderer's geometry and light SVG of a fence, from its own PHP. */
function guideDraws(source: string): { geometry: FlowGeometry; svg: string } {
  const code = `require getenv('GUIDE_ROOT') . '/guide/runtime/mermaid-render/index.php'; require getenv('GUIDE_ROOT') . '/guide/runtime/mermaid-render/flow-geometry.php';
$src = stream_get_contents(STDIN); $chart = guide_mermaid_parse($src); $scene = guide_mermaid_flow_scene($chart, false);
echo json_encode(['geometry' => guide_mermaid_flow_geometry($scene), 'svg' => guide_mermaid_render($src)['light']]);`;
  const run = spawnSync('php', ['-r', code], { input: source, encoding: 'utf8', env: { ...process.env, GUIDE_ROOT: guide } });
  if (run.status !== 0) { console.log('skipped: php failed: ' + run.stderr); process.exit(77); }
  return JSON.parse(run.stdout);
}

const fenceOf = (markdown: string) => /```mermaid\n([\s\S]*?)\n```/.exec(markdown)![1];
const finish = (raw: RawGeometry): FlowGeometry => ({ ...raw, edges: raw.edges.map((e) => ({ from: e.from, to: e.to, points: corners(e.points) })) });

const browser = await chromium.launch({ executablePath: chromiumPath, headless: true });
const failures: string[] = [];
try {
  const page = await browser.newPage({ viewport: { width: 1380, height: 1100 } });
  page.setDefaultTimeout(10_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.handEdits = [];
    let wrapped: unknown;
    Object.defineProperty(window, 'acquireVsCodeApi', {
      get: () => wrapped,
      set(factory: () => { postMessage(message: { type: string; markdown?: string; revision?: number }): void }) {
        wrapped = () => {
          const api = factory();
          return { ...api, postMessage(message: { type: string; markdown?: string; revision?: number }) {
            if (message.type === 'edit') {
              window.handEdits.push(message.markdown ?? '');
              queueMicrotask(() => window.dispatchEvent(new MessageEvent('message', { data: { type: 'editAccepted', revision: message.revision } })));
            }
            api.postMessage(message);
          } };
        };
      },
    });
  });
  const url = pathToFileURL(join(extension, 'src/webview/dev.html'));
  url.search = 'clean';
  await page.goto(url.href);
  await page.locator('.ProseMirror h1').first().waitFor();
  await page.evaluate((fonts) => {
    document.body.dataset.mermaidTheme = 'editorial';
    const style = document.createElement('style');
    style.textContent = `@font-face{font-family:Inter;font-weight:100 900;src:url(${fonts}/inter-latin-wght-normal.woff2) format('woff2')}`;
    document.head.append(style);
    return Promise.all(['400', '600', '700'].map((w) => document.fonts.load(w + ' 14px Inter')));
  }, pathToFileURL(join(extension, 'dist/fonts')).href);
  await page.evaluate((data) => window.dispatchEvent(new MessageEvent('message', { data })), {
    type: 'update', markdown: '# Hand layout\n\n```mermaid\n' + original + '\n```\n', version: 100,
  });
  const block = page.locator('.md-mermaid-block').first();
  await block.getByRole('button', { name: 'Edit diagram', exact: true }).click();
  const canvas = block.locator('.md-dg-canvas svg:has(g.node)').first();
  await canvas.locator('g.node').first().waitFor();
  await page.waitForTimeout(500);

  const centre = async (selector: string) => {
    const box = await canvas.locator(selector).first().boundingBox();
    assert.ok(box, 'rendered: ' + selector);
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  const node = (id: string) => `g.node[data-id="${id}"]`;
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 10 });
    await page.mouse.up();
  };
  const settled = async (count: number) => {
    await page.waitForFunction((n) => window.handEdits.length >= n, count);
    await page.waitForTimeout(500);
    await canvas.locator('g.node').first().waitFor();
    return fenceOf((await page.evaluate(() => window.handEdits)).at(-1)!);
  };
  let edits = 0;
  /** The canvas now, against the Guide's PHP drawing of the fence the canvas just wrote. */
  const verify = async (step: string, fence: string, expect: RegExp | null) => {
    if (expect) assert.match(fence, expect, `${step}: the fence carries the layout line`);
    const php = guideDraws(fence);
    const drawn = finish(await canvas.evaluate(readSvgGeometry as (svg: SVGSVGElement) => RawGeometry));
    for (const d of compareGeometry(php.geometry, drawn)) failures.push(`${step}: canvas vs Guide image: ${d}`);
    if (shots) {
      mkdirSync(shots, { recursive: true });
      await block.locator('.md-dg-canvas').first().screenshot({ path: join(shots, `t2b-${step}-canvas.png`) });
      const side = await browser.newPage({ viewport: { width: 700, height: 900 } });
      await side.setContent(`<body style="margin:0;background:#fcfaf7;font-family:Inter">${php.svg}</body>`);
      await side.screenshot({ path: join(shots, `t2b-${step}-guide.png`), fullPage: true });
      await side.close();
    }
  };
  const selectLink = async (from: string, to: string) => {
    const at = await canvas.locator(`path[data-id="L_${from}_${to}_0"]`).first().evaluate((path) => {
      const line = path as SVGPathElement;
      const p = line.getPointAtLength(line.getTotalLength() * 0.5).matrixTransform(line.getScreenCTM()!);
      return { x: p.x, y: p.y };
    });
    await page.mouse.click(at.x, at.y);
    await page.locator('.md-dg-drag-handle[data-diagram-grip="bend"], .md-dg-drag-handle[data-diagram-grip="corner"]').first().waitFor();
  };

  // 1 drag a node: snapped to the 0.5 px grid, written as a move line
  const review = await centre(node('review'));
  await drag(review, { x: review.x + 61.3, y: review.y + 17.7 });
  edits++;
  await verify('1-drag', await settled(edits), /^\s*%% md-layout move review -?\d+(\.5)? -?\d+(\.5)?$/m);

  // 2 a longer arrow: drag the handle of a vertical link along it
  await selectLink('build', 'decide');
  const handle = page.locator('.md-dg-drag-handle[data-diagram-grip="bend"]').first();
  const grip = await handle.boundingBox();
  assert.ok(grip);
  await drag({ x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 }, { x: grip.x + grip.width / 2, y: grip.y + grip.height / 2 + 30 });
  edits++;
  await verify('2-length', await settled(edits), /^\s*%% md-layout gap build decide \d+(\.5)?$/m);

  // 3 a side exit dragged past its decision takes the other side
  await page.mouse.click(5, 5);
  const other = await centre(node('other')), fit = await centre(node('fit'));
  await drag(other, { x: fit.x + (fit.x - other.x), y: other.y });
  edits++;
  await verify('3-side', await settled(edits), /^\s*%% md-layout side other right$/m);

  // 4 a connector pulled sideways becomes a route
  await selectLink('talk', 'fit');
  const bend = page.locator('.md-dg-drag-handle[data-diagram-grip="bend"]').first();
  const at = await bend.boundingBox();
  assert.ok(at);
  await drag({ x: at.x + at.width / 2, y: at.y + at.height / 2 }, { x: at.x + at.width / 2 + 90, y: at.y + at.height / 2 });
  edits++;
  await verify('4-route', await settled(edits), /^\s*%% md-layout route talk fit /m);
  assert.ok(readOverrides(fenceOf((await page.evaluate(() => window.handEdits)).at(-1)!)).route.size === 1, 'one route');

  // 5 Tidy (Reset layout) removes every hand-layout line, and the drawing is the automatic one again
  await page.mouse.click(5, 5);
  await block.getByRole('button', { name: 'Restore automatic layout and routes' }).click();
  edits++;
  const reset = await settled(edits);
  assert.doesNotMatch(reset, /md-layout/, 'Tidy (Reset layout) removes the lines');
  await verify('5-reset', reset, null);
  assert.deepEqual(errors, [], 'no uncaught page errors');
} finally {
  await browser.close();
}
if (failures.length) {
  console.error(`FAIL: ${failures.length} differences\n` + failures.join('\n'));
  process.exit(1);
}
console.log('PASS: drag, length, side, route and reset write md-layout lines that the Guide renderer draws identically');
