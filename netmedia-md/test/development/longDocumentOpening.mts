// Browser-side opening probes and phase attribution for the long-document dev harness.
import type { HostMessage } from '../../src/protocol.ts';

interface Interval { name: string; start: number; ms: number }
type Task = Interval & { phases: { name: string; overlapMs: number }[] };

export async function observeOpening({ update, sections }: { update: HostMessage; sections: number }) {
  const recorded: PerformanceEntry[] = [];
  const supported = PerformanceObserver.supportedEntryTypes.filter(type => ['longtask', 'long-animation-frame'].includes(type));
  const observer = new PerformanceObserver(list => recorded.push(...list.getEntries()));
  for (const type of supported) observer.observe({ type });
  const start = performance.now();
  window.dispatchEvent(new MessageEvent('message', { data: update }));
  const frame = () => new Promise<void>(done => requestAnimationFrame(() => done()));
  const editor = document.querySelector<HTMLElement>('.ProseMirror')!;
  const rows = document.getElementsByClassName('md-outline-row');
  const lastLink = 'a[href="#runbook-' + sections + '"]';
  let textMs = 0, tocMs = 0, diagramMs = 0, outlineMs = 0, minimapMs = 0;
  let ready = false;
  while (!ready) {
    await frame();
    const elapsed = performance.now() - start;
    if (!textMs && editor.isContentEditable && editor.firstElementChild?.textContent === 'Long-document benchmark') textMs = elapsed;
    if (!tocMs && editor.querySelector('nav[data-managed-toc]')?.querySelector(lastLink)?.closest('nav')?.querySelectorAll('a[href]').length === sections + 1) tocMs = elapsed;
    if (!outlineMs && rows.length === sections + 1 && rows[sections]?.textContent?.includes('Runbook ' + sections)) outlineMs = elapsed;
    if (!diagramMs && editor.querySelector('.md-preview-artwork svg')) diagramMs = elapsed;
    if (!minimapMs && !document.querySelector('.md-minimap[aria-busy=true]')
      && performance.getEntriesByName('md:minimap', 'measure').some(e => e.startTime >= start)) {
      const tile = document.querySelector<HTMLCanvasElement>('.md-minimap-tile[style*="top"]');
      const root = document.querySelector<HTMLElement>('.md-minimap');
      if (tile && root && tile.height === Math.round(root.clientHeight * devicePixelRatio)) {
        // Blank bootstrap canvases have no document marks halfway down the strip.
        const band = tile.getContext('2d')?.getImageData(0, Math.floor(tile.height / 2), tile.width, 4);
        if (band?.data.some((value, i) => i % 4 === 3 && value > 0)) minimapMs = elapsed;
      }
    }
    ready = Boolean(textMs && tocMs && diagramMs && outlineMs && minimapMs);
    if (elapsed > 30_000) throw Error('Opening timed out ' + JSON.stringify({ textMs,tocMs,diagramMs,outlineMs,minimapMs,rows:rows.length }));
  }
  const end = performance.now();
  // Entries for the final presentation frame may be delivered in the next task.
  await frame();
  await new Promise(resolve => setTimeout(resolve, 50));
  recorded.push(...observer.takeRecords());
  observer.disconnect();
  const phases = performance.getEntriesByType('measure')
    .filter(e => /^md:(toc|outline|minimap)/.test(e.name) && e.startTime >= start && e.startTime < end)
    .map(e => ({ name: e.name, start: e.startTime - start, ms: e.duration }));
  const tasks: Task[] = recorded.filter(e => e.startTime < end && e.startTime + e.duration > start).map(entry => {
    const t = entry.startTime - start;
    return { name: entry.entryType, start: t, ms: entry.duration, phases: phases.flatMap(p => {
      const overlapMs = Math.min(t + entry.duration, p.start + p.ms) - Math.max(t, p.start);
      return overlapMs > 0 ? [{ name: p.name, overlapMs }] : [];
    }) };
  });
  return { textMs, tocMs, diagramMs, outlineMs, minimapMs, supported, tasks, phases };
}

export function summarizeEntries(runs: Awaited<ReturnType<typeof observeOpening>>[]) {
  return Object.fromEntries(runs[0].supported.map(name => {
    const samples = runs.flatMap(run => run.tasks.filter(t => t.name === name));
    return [name, { count: samples.length, meanCountPerOpen: samples.length / runs.length,
      totalMs: samples.reduce((sum,t) => sum + t.ms, 0), maxMs: Math.max(0, ...samples.map(t => t.ms)) }];
  }));
}
