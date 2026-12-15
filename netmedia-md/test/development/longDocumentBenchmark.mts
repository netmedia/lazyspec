// Measure opening phases, input cadence and renderer-main occupancy in the standalone webview.
// MD_BENCH_BYTES=200000 selects the medium fixture. MD_BENCH_SHOTS captures both themes and startup interactions.
// MD_CHROMIUM overrides system Chrome; MD_BENCH_HARNESS selects a frozen dev.html for comparison.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { checkOpening, checkEarlyEdit, inspectStartupInput, watchEdits } from './longDocumentChecks.mts';
import { traceFrames } from './longDocumentTrace.mts';
import { observeOpening, summarizeEntries } from './longDocumentOpening.mts';
import { MAX_BYTES, type HostMessage } from '../../src/protocol.ts';

const root = join(import.meta.dirname, '../..');
const url = pathToFileURL(process.env.MD_BENCH_HARNESS ?? join(root, 'src/webview/dev.html')).href + '?clean&benchmark';
const chrome = process.env.MD_CHROMIUM ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const viewport = { width: 1280, height: 800 };
const openRuns = Number(process.env.MD_BENCH_RUNS ?? 20);
assert.ok(Number.isInteger(openRuns) && openRuns >= 1);
const shotDir = process.env.MD_BENCH_SHOTS;
const limit = Number(process.env.MD_BENCH_BYTES ?? 1_000_000);
assert.ok(limit >= 100_000 && limit <= 1_000_000);
const actionRuns = 50;
const anchor = 'Edit benchmark anchor.';
const diagram = (label: string) => ['```mermaid', `flowchart LR\n  A[${label}] --> B[Review] --> C[Publish]`, '```'].join('\n');
const paragraph = 'The team reviews the rollout and records evidence from each environment. Owners check the acceptance criteria before escalating any open issue. The next shift can read the handoff, retry the validation, and compare results with the previous release.';
const blocks = ['# Long-document benchmark', anchor, diagram('Draft')];
const tocLinks = ['- [Long-document benchmark](#long-document-benchmark)'];
const toc = () => '<!-- netmedia.md:toc -->\n\n' + tocLinks.join('\n') + '\n\n<!-- /netmedia.md:toc -->';
let sections = 0;
let length = blocks.join('\n\n').length + toc().length + 2;
while (length < limit) {
  const section = [
    `## Runbook ${sections + 1}`,
    ...Array.from({ length: 12 }, (_, index) => `Checkpoint ${index + 1}. ${paragraph}`),
    '| Check | Owner | Result |\n| --- | --- | --- |\n| Build | Release team | Passed |\n| Smoke test | On-call | Pending |',
    '```ts\nconst checks = ["build", "smoke-test"];\nfor (const check of checks) console.log(check);\n```',
    ...(sections % 40 === 0 ? [diagram(`Runbook ${sections + 1}`)] : []),
  ].join('\n\n');
  const link = `  - [Runbook ${sections + 1}](#runbook-${sections + 1})`;
  if (length + section.length + link.length + 4 > limit) break;
  tocLinks.push(link);
  blocks.push(section);
  length += section.length + link.length + 3;
  sections++;
}
blocks.splice(3, 0, toc());
const markdown = blocks.join('\n\n') + '\n';
const bytes = Buffer.byteLength(markdown);
assert.ok(bytes > limit - 5_000 && bytes <= limit && bytes < MAX_BYTES);

async function prepare(page: Page, theme = 'light') {
  await page.goto(url + '&theme=' + theme);
  await page.locator('.ProseMirror[contenteditable=true]').waitFor();
}

const update: HostMessage = { type: 'update', markdown, version: 1 };

async function screenshots(page: Page, theme: string, dir: string) {
  await watchEdits(page);
  await prepare(page, theme);
  const started = Date.now();
  const inspection = await page.evaluateHandle(checkOpening, update);
  const capture = (name: string) => page.screenshot({path: join(dir, theme + '-' + name + '.png')});
  await capture('open');
  await page.waitForTimeout(Math.max(0, 3_000 - (Date.now() - started)));
  await capture('3s');
  const result = await inspection.evaluate(check => check.finish());
  const titles = ['Long-document benchmark', ...Array.from({ length: sections }, (_, i) => 'Runbook ' + (i + 1))];
  assert.deepEqual(await page.locator('.md-outline-title').allTextContents(), titles);
  const links = await page.locator('nav[data-managed-toc] a[href]').evaluateAll(nodes =>
    nodes.map(node => [node.textContent, node.getAttribute('href')]));
  assert.deepEqual(links, titles.map(title => [title, '#' + title.toLowerCase().replaceAll(' ', '-')]));
  await inspection.dispose();
  await page.locator('.md-outline-toggle').click();
  await page.locator('.md-outline:not(.md-outline-hidden) .md-outline-row').first().waitFor();
  await capture('outline');
  assert.equal(result.editCount, 0, 'Opening posted an edit');
  assert.equal(result.ended.scrollY, result.started.scrollY, 'Scroll moved during opening');
  assert.deepEqual(result.busy, [], 'Preloader still visible in the settled editor');
  return result;
}

/** Frame intervals spanning the first to last input and the following paint opportunity. */
async function recordFrames(page: Page, type: 'keydown' | 'wheel', action: () => Promise<void>) {
  const recorder = await page.evaluateHandle(event => {
    let previous = 0, active = false;
    const intervals: number[] = [];
    const start = () => { active = true; };
    window.addEventListener(event, start, {capture: true, once: true});
    const sample = (now: number) => {
      if (active && previous && now > previous) intervals.push(now - previous);
      previous = now;
      frame = requestAnimationFrame(sample);
    };
    let frame = requestAnimationFrame(sample);
    return { finish: async () => {
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      cancelAnimationFrame(frame);
      window.removeEventListener(event, start, true);
      return intervals;
    } };
  }, type);
  try {
    await action();
    return await recorder.evaluate(r => r.finish());
  } finally { await recorder.dispose(); }
}

async function measureInput(page: Page, eventType: 'keydown' | 'wheel', act: () => Promise<void>) {
  const observation = await page.evaluateHandle(type => {
    const result = new Promise<number>(resolve => {
      const listeners = new AbortController();
      const timeout = window.setTimeout(() => {
        listeners.abort();
        resolve(NaN);
      }, 5_000);
      const initialScroll = window.scrollY;
      const finish = (start: number) => {
        clearTimeout(timeout);
        listeners.abort();
        resolve(performance.now() - start);
      };
      window.addEventListener(type, () => {
        const start = performance.now();
        const nextFrame = () => {
          if (listeners.signal.aborted) return;
          if (type === 'wheel' && window.scrollY === initialScroll) requestAnimationFrame(nextFrame);
          else finish(start);
        };
        requestAnimationFrame(nextFrame);
      }, { capture: true, once: true, passive: true, signal: listeners.signal });
    });
    return { result };
  }, eventType);
  try {
    await act();
    const elapsed = await observation.evaluate(({ result }) => result);
    assert.ok(Number.isFinite(elapsed), `No frame observed after ${eventType}`);
    return elapsed;
  } finally {
    await observation.dispose();
  }
}

async function startupInput(page: Page, type: 'keydown' | 'wheel') {
  await prepare(page);
  await page.mouse.move(viewport.width / 2, viewport.height / 2);
  const inspection = await page.evaluateHandle(inspectStartupInput, { update, sections, type });
  const samples = await recordFrames(page, type, async () => {
    for (let i = 0; i < actionRuns; i++) {
      await measureInput(page, type, () => type === 'keydown' ? page.keyboard.press('x') : page.mouse.wheel(0, 48));
    }
  });
  const input = await inspection.evaluate(result => result());
  await inspection.dispose();
  if (type === 'keydown') assert.equal(await page.locator('.ProseMirror > p').first().textContent(), anchor + 'x'.repeat(actionRuns));
  return { ...input, frames: samples, cadence: summarizeFrames(samples) };
}

async function traceSettledInput(page: Page) {
  await prepare(page);
  await page.evaluate(observeOpening, { update, sections });
  const edit = page.locator('.ProseMirror > p').first();
  await edit.click();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
  const results: Partial<Record<'keydown' | 'wheel', { taskEvents: number; summary: ReturnType<typeof summarizeFrames>; samples: number[] }>> = {};
  for (const type of ['keydown', 'wheel'] as const) {
    await page.waitForTimeout(1_000);
    const traced = await traceFrames(page, type, async () => {
      for (let i = 0; i < actionRuns; i++) {
        await measureInput(page, type, () => type === 'keydown' ? page.keyboard.press('x') : page.mouse.wheel(0, 48));
      }
    });
    results[type] = { ...traced, summary: summarizeFrames(traced.samples) };
  }
  assert.equal(await edit.textContent(), anchor + 'x'.repeat(actionRuns));
  return results;
}

function summarize(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p: number) => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2));
  return { samples: samples.length, p50Ms: percentile(0.50), p95Ms: percentile(0.95), maxMs: percentile(1) };
}

function summarizeFrames(values: number[]) {
  return { ...summarize(values), overBudgetPercent: 100 * values.filter(ms => ms > 8.33).length / values.length };
}

const samples = { openText: [] as number[], openWithDiagram: [] as number[], type: [] as number[], delete: [] as number[], scroll: [] as number[] };
const opening: Awaited<ReturnType<typeof observeOpening>>[] = [];
const visualChecks: Record<string, Awaited<ReturnType<typeof screenshots>>> = {};
let rendererMain: Awaited<ReturnType<typeof traceSettledInput>>;
const startup: Partial<Record<'keydown' | 'wheel', Awaited<ReturnType<typeof startupInput>>>> = {};
let earlyEdit: Awaited<ReturnType<typeof checkEarlyEdit>> | undefined;
const frames = { type: [] as number[], scroll: [] as number[], idle: [] as number[] };
const flags = ['--disable-gpu-vsync', '--disable-frame-rate-limit'];
const browser = await chromium.launch({ executablePath: chrome, headless: true, args: flags });
const browserVersion = browser.version();
try {
  // Warm up Chromium and the harness once, then open each sample in a fresh browser context.
  for (let run = 0; run <= openRuns; run++) {
    const page = await browser.newPage({ viewport });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
    try {
      await prepare(page);
      const timing = await page.evaluate(observeOpening, {update, sections});
      if (run > 0) {
        opening.push(timing);
        samples.openText.push(timing.textMs);
        samples.openWithDiagram.push(timing.diagramMs);
        if (run % 5 === 0) console.log(`Measured ${run}/${openRuns} document openings.`);
      }
      if (run === openRuns) {
        console.log('Measuring typing, backspace and scrolling.');
        const prose = page.locator('.ProseMirror');
        assert.equal(await prose.locator('h2').count(), sections);
        assert.equal(await prose.locator('table').count(), sections);
        assert.equal(await prose.locator('code.language-ts').count(), sections);
        const edit = prose.locator('p').first();
        await edit.click();
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowRight' : 'End');
        const type = () => measureInput(page, 'keydown', () => page.keyboard.press('x'));
        const erase = () => measureInput(page, 'keydown', () => page.keyboard.press('Backspace'));
        await type();
        await erase();
        frames.type = await recordFrames(page, 'keydown', async () => {
          for (let i = 0; i < actionRuns; i++) samples.type.push(await type());
        });
        assert.equal(await edit.textContent(), anchor + 'x'.repeat(actionRuns));
        for (let i = 0; i < actionRuns; i++) samples.delete.push(await erase());
        assert.equal(await edit.textContent(), anchor);
        await page.mouse.move(viewport.width / 2, viewport.height / 2);
        frames.scroll = await recordFrames(page, 'wheel', async () => {
          for (let i = 0; i < actionRuns; i++) {
            samples.scroll.push(await measureInput(page, 'wheel', () => page.mouse.wheel(0, 48)));
          }
        });
        // Independent settled, no-input cadence reference in the same Chrome context.
        await page.waitForTimeout(1_000);
        frames.idle = await page.evaluate(async () => {
          const values: number[] = [];
          const frame = () => new Promise<number>(resolve => requestAnimationFrame(resolve));
          let previous = await frame();
          while (values.length < 100) {
            const next = await frame();
            if (next > previous) values.push(next - previous);
            previous = next;
          }
          return values;
        });
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
  if (shotDir) {
    await mkdir(shotDir, {recursive: true});
    for (const theme of ['light', 'dark']) {
      const page = await browser.newPage({ viewport });
      try { visualChecks[theme] = await screenshots(page, theme, shotDir); } finally { await page.close(); }
    }
    const page = await browser.newPage({ viewport });
    try {
      await watchEdits(page);
      await prepare(page);
      earlyEdit = await checkEarlyEdit(page, update, sections, anchor);
    } finally { await page.close(); }
    for (const type of ['keydown', 'wheel'] as const) {
      const page = await browser.newPage({ viewport });
      try { startup[type] = await startupInput(page, type); } finally { await page.close(); }
    }
  }
  const tracePage = await browser.newPage({ viewport });
  try { rendererMain = await traceSettledInput(tracePage); } finally { await tracePage.close(); }
} finally {
  await browser.close();
}

const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const summary = Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, summarize(values)]));
for (const name of ['outlineMs', 'tocMs', 'minimapMs'] as const) {
  summary[name] = summarize(opening.map(run => run[name]));
}
const cadence = Object.fromEntries(Object.entries(frames).map(([name, values]) => [name, summarizeFrames(values)]));
const tasks = summarizeEntries(opening);
const evidence = join(root, '../plans/evidence');
await mkdir(evidence, { recursive: true });
const output = join(await mkdtemp(join(evidence, 'long-document-')), 'results.json');
await writeFile(output, JSON.stringify({
  version, timestamp: new Date().toISOString(), methodology: 2, openRuns, flags,
  environment: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, browserVersion, node: process.version, viewport },
  fixture: { bytes, sections, sha256: createHash('sha256').update(markdown).digest('hex') }, summary, cadence, tasks, opening, samples, frames, visualChecks, earlyEdit, startup, rendererMain,
}, null, 2) + '\n');
console.table(summary);
console.table(cadence);
console.table(tasks);
console.table(Object.fromEntries(Object.entries(rendererMain).map(([name, value]) => [name, value.summary])));
console.log(`Completed with ${bytes.toLocaleString()} bytes across ${sections} sections. Results: ${output}`);
