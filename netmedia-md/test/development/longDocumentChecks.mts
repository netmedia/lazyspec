// Independent large-document QA pages. Geometry reads and screenshots stay outside timing samples.
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import type { HostMessage } from '../../src/protocol.ts';

declare global {
  interface Window { benchmarkEdits: string[] }
}

/** Observe the same messages the harness host receives, before the editor acquires its bridge. */
export async function watchEdits(page: Page) {
  await page.addInitScript(() => {
    window.benchmarkEdits = [];
    let acquire: typeof acquireVsCodeApi;
    Object.defineProperty(window, 'acquireVsCodeApi', {
      get: () => acquire,
      set(factory: typeof acquireVsCodeApi) {
        acquire = () => {
          const host = factory();
          const send = host.postMessage.bind(host);
          host.postMessage = message => {
            if (message.type === 'edit') window.benchmarkEdits.push(message.markdown);
            send(message);
          };
          return host;
        };
      },
    });
  });
}

export async function checkOpening(update: HostMessage) {
  const geometry = () => {
    const rect = (selector: string) => {
      const box = document.querySelector(selector)?.getBoundingClientRect();
      return box && { x: box.x, y: box.y, width: box.width, height: box.height };
    };
    return {
      scrollY: window.scrollY, heading: rect('.ProseMirror h1'), paragraph: rect('.ProseMirror > p'),
      firstSection: rect('.ProseMirror h2'), minimap: rect('.md-minimap'), toc: rect('[data-managed-toc]'),
    };
  };
  const shifts: { time: number; score: number }[] = [];
  const observer = new PerformanceObserver(list => {
    for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
      if (!entry.hadRecentInput) shifts.push({ time: entry.startTime, score: entry.value });
    }
  });
  const shiftSupported = PerformanceObserver.supportedEntryTypes.includes('layout-shift');
  if (shiftSupported) observer.observe({ type: 'layout-shift' });
  window.dispatchEvent(new MessageEvent('message', { data: update }));
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  const started = geometry();
  const firstFrame = performance.now();
  return { finish() {
    observer.disconnect();
    const ended = geometry();
    const busy = [...document.querySelectorAll('.md-outline-list[aria-busy=true],.md-minimap[aria-busy=true],nav[data-managed-toc][aria-busy=true],.md-toc-pending')]
      .map(e => e.className);
    return { started, ended, editCount: window.benchmarkEdits.length, busy, shiftSupported, shifts: shifts.filter(s => s.time > firstFrame) };
  } };
}

export async function checkEarlyEdit(page: Page, update: HostMessage, sections: number, anchor: string) {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  const inspection = await page.evaluateHandle(async data => {
    window.dispatchEvent(new MessageEvent('message', { data }));
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
    const editor = document.querySelector<HTMLElement>('.ProseMirror')!;
    const paragraph = editor.querySelector('p')!.firstChild!;
    editor.focus({ preventScroll: true });
    document.getSelection()!.collapse(paragraph, paragraph.textContent!.length);
    const state = () => ({ outlineRows: document.getElementsByClassName('md-outline-row').length,
      tocLinks: editor.querySelectorAll('nav[data-managed-toc] a[href]').length,
      miniPending: !performance.getEntriesByName('md:minimap', 'measure').length || !!document.querySelector('.md-minimap[aria-busy=true]') });
    const first = state();
    const keydown = new Promise<ReturnType<typeof state>>(resolve => window.addEventListener('keydown', () => resolve(state()), { capture: true, once: true }));
    return { first, keydown };
  }, update);
  await page.keyboard.press('x');
  await page.waitForFunction(count =>
    document.getElementsByClassName('md-outline-row').length === count &&
    document.querySelectorAll('nav[data-managed-toc] a[href]').length === count &&
    !!document.querySelector('.md-minimap-tile[style*="top"]') &&
    !document.querySelector('.md-minimap[aria-busy=true]'), sections + 1);
  assert.equal(await page.locator('.ProseMirror > p').first().textContent(), anchor + 'x');
  assert.equal(await page.locator('.md-outline-row').last().textContent(), 'Runbook ' + sections);
  assert.equal(await page.locator('nav[data-managed-toc] a[href]').last().getAttribute('href'), '#runbook-' + sections);
  await page.waitForFunction(() => window.benchmarkEdits.length > 0);
  assert.ok(update.type === 'update');
  const actual = await page.evaluate(() => window.benchmarkEdits.at(-1));
  assert.ok(actual === update.markdown.replace(anchor, anchor + 'x'), 'Early edit changed unrelated Markdown');
  const phases = await inspection.evaluate(async value => ({ firstFrame: value.first, keydown: await value.keydown }));
  await inspection.dispose();
  assert.deepEqual(errors, []);
  return { phases, preservedEdit: true };
}

/** Count real inputs landing before the three projections are populated on a fresh opening. */
export async function inspectStartupInput({ update, sections, type }: {
  update: HostMessage; sections: number; type: 'keydown' | 'wheel'
}) {
  window.dispatchEvent(new MessageEvent('message', { data: update }));
  await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
  const editor = document.querySelector<HTMLElement>('.ProseMirror')!;
  if (type === 'keydown') {
    editor.focus({ preventScroll: true });
    const text = editor.querySelector('p')!.firstChild!;
    document.getSelection()!.collapse(text, text.textContent!.length);
  }
  let pending = 0, events = 0;
  let settled = false;
  const onInput = () => {
    events++;
    if (settled) return;
    settled = document.getElementsByClassName('md-outline-row').length === sections + 1 &&
      !!editor.querySelector('nav[data-managed-toc] a[href="#runbook-' + sections + '"]') &&
      !document.querySelector('.md-minimap[aria-busy=true]') &&
      !!document.querySelector('.md-minimap-tile[style*="top"]');
    if (!settled) pending++;
  };
  window.addEventListener(type, onInput, { capture: true, passive: true });
  return () => {
    window.removeEventListener(type, onInput, true);
    return { events, beforeReady: pending, scrollY: window.scrollY };
  };
}
