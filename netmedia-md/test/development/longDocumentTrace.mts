// Occupied renderer-main time per rAF interval, measured on independent Chrome trace runs.
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

interface TraceEvent { name: string; pid: number; tid: number; ts: number; dur?: number; ph: string }

export async function traceFrames(page: Page, type: 'keydown' | 'wheel', action: () => Promise<void>) {
  const cdp = await page.context().newCDPSession(page);
  const events: TraceEvent[] = [];
  cdp.on('Tracing.dataCollected', data => {
    for (const e of data.value) {
      if (e.name.startsWith('md-bench:') || e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask') {
        events.push({ name: e.name, pid: Number(e.pid), tid: Number(e.tid), ts: Number(e.ts), dur: Number(e.dur), ph: e.ph });
      }
    }
  });
  const drained = new Promise<void>(resolve => cdp.once('Tracing.tracingComplete', () => resolve()));
  try {
    await cdp.send('Tracing.start', { categories: 'toplevel,blink.user_timing', options: 'record-as-much-as-possible' });
    const recorder = await page.evaluateHandle(async event => {
      let handle = 0;
      const frame = () => {
        performance.mark('md-bench:frame');
        handle = requestAnimationFrame(frame);
      };
      window.addEventListener(event, () => performance.mark('md-bench:input'), { capture: true, once: true });
      handle = requestAnimationFrame(frame);
      await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
      return { finish: async () => {
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
        cancelAnimationFrame(handle);
      } };
    }, type);
    await action();
    await recorder.evaluate(r => r.finish());
    await recorder.dispose();
    await cdp.send('Tracing.end');
    await drained;
    const input = events.find(e => e.name === 'md-bench:input');
    assert.ok(input, 'No native input trace marker');
    const main = events.filter(e => e.pid === input.pid && e.tid === input.tid);
    const frames = main.filter(e => e.name === 'md-bench:frame').map(e => e.ts).sort((a,b) => a - b);
    const start = frames.filter(ts => ts <= input.ts).length - 1;
    assert.ok(start >= 0 && start + 1 < frames.length, 'No frame markers bracketing the input');
    const tasks = main.filter(e => e.ph === 'X' && (e.name === 'RunTask' || e.name === 'ThreadControllerImpl::RunTask') && e.dur)
      .sort((a,b) => a.ts - b.ts);
    assert.ok(tasks.length, 'No renderer-main task trace records');
    const samples: number[] = [];
    // Compute the union, since Chrome may emit both a generic and a scheduler-specific task for one dispatch.
    for (let i = start; i + 1 < frames.length; i++) {
      const from = frames[i], to = frames[i+1];
      let covered = from, busy = 0;
      for (const task of tasks) {
        if (task.ts >= to) break;
        const end = Math.min(to, task.ts + task.dur!);
        if (end <= covered) continue;
        busy += end - Math.max(covered, task.ts);
        covered = end;
      }
      samples.push(busy / 1000); // Trace timestamps and durations are microseconds.
    }
    return { taskEvents: tasks.length, samples };
  } finally { await cdp.detach(); }
}
