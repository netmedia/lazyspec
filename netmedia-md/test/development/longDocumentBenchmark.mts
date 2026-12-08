// Measure the standalone Visual Markdown webview with a repeatable near-limit document.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { arch, cpus, platform, release } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium, type Page } from 'playwright-core';
import { MAX_BYTES, type HostMessage } from '../../src/protocol.ts';

const root = join(import.meta.dirname, '../..');
const url = pathToFileURL(join(root, 'src/webview/dev.html')).href + '?clean&benchmark';
const chrome = process.env.MD_CHROMIUM ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const viewport = { width: 1280, height: 800 };
const openRuns = 20;
const actionRuns = 50;
const anchor = 'Edit benchmark anchor.';
const diagram = (label: string) => ['```mermaid', `flowchart LR\n  A[${label}] --> B[Review] --> C[Publish]`, '```'].join('\n');
const paragraph = 'The team reviews the rollout and records evidence from each environment. Owners check the acceptance criteria before escalating any open issue. The next shift can read the handoff, retry the validation, and compare results with the previous release.';
const blocks = ['# Long-document benchmark', anchor, diagram('Draft')];
const limit = 1_000_000;
let sections = 0;
let length = blocks.join('\n\n').length;
while (length < limit) {
  const section = [
    `## Runbook ${sections + 1}`,
    ...Array.from({ length: 12 }, (_, index) => `Checkpoint ${index + 1}. ${paragraph}`),
    '| Check | Owner | Result |\n| --- | --- | --- |\n| Build | Release team | Passed |\n| Smoke test | On-call | Pending |',
    '```ts\nconst checks = ["build", "smoke-test"];\nfor (const check of checks) console.log(check);\n```',
    ...(sections % 40 === 0 ? [diagram(`Runbook ${sections + 1}`)] : []),
  ].join('\n\n');
  if (length + section.length + 2 > limit) break;
  blocks.push(section);
  length += section.length + 2;
  sections++;
}
const markdown = blocks.join('\n\n') + '\n';
const bytes = Buffer.byteLength(markdown);
assert.ok(bytes > 990_000 && bytes < MAX_BYTES);

async function openDocument(page: Page) {
  await page.goto(url);
  await page.locator('.ProseMirror').waitFor();
  const update: HostMessage = { type: 'update', markdown, version: 1 };
  return page.evaluate(async data => {
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const start = performance.now();
    window.dispatchEvent(new MessageEvent('message', { data }));
    await frame();
    const textMs = performance.now() - start;
    await document.fonts.ready;
    while (!document.querySelector('.ProseMirror .md-preview-artwork svg')) {
      if (performance.now() - start > 15_000) throw new Error('The first Mermaid diagram did not render');
      await frame();
    }
    return { textMs, diagramMs: performance.now() - start };
  }, update);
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

function summarize(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const percentile = (p: number) => Number(sorted[Math.ceil(p * sorted.length) - 1].toFixed(2));
  return { samples: samples.length, p50Ms: percentile(0.50), p95Ms: percentile(0.95) };
}

const samples = { openText: [] as number[], openWithDiagram: [] as number[], type: [] as number[], delete: [] as number[], scroll: [] as number[] };
const browser = await chromium.launch({ executablePath: chrome, headless: true });
const browserVersion = browser.version();
try {
  // Warm up Chromium and the harness once, then open each sample in a fresh browser context.
  for (let run = 0; run <= openRuns; run++) {
    const page = await browser.newPage({ viewport });
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    try {
      const timing = await openDocument(page);
      if (run > 0) {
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
        for (let i = 0; i < actionRuns; i++) samples.type.push(await type());
        assert.equal(await edit.textContent(), anchor + 'x'.repeat(actionRuns));
        for (let i = 0; i < actionRuns; i++) samples.delete.push(await erase());
        assert.equal(await edit.textContent(), anchor);
        await page.mouse.move(viewport.width / 2, viewport.height / 2);
        for (let i = 0; i < actionRuns; i++) {
          samples.scroll.push(await measureInput(page, 'wheel', () => page.mouse.wheel(0, 48)));
        }
      }
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}

const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
const summary = Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, summarize(values)]));
const evidence = join(root, '../plans/evidence');
await mkdir(evidence, { recursive: true });
const output = join(await mkdtemp(join(evidence, 'long-document-')), 'results.json');
await writeFile(output, JSON.stringify({
  version, timestamp: new Date().toISOString(), methodology: 1,
  environment: { platform: platform(), release: release(), arch: arch(), cpu: cpus()[0]?.model, browserVersion, node: process.version, viewport },
  fixture: { bytes, sections, sha256: createHash('sha256').update(markdown).digest('hex') }, summary, samples,
}, null, 2) + '\n');
console.table(summary);
console.log(`Completed with ${bytes.toLocaleString()} bytes across ${sections} sections. Results: ${output}`);
