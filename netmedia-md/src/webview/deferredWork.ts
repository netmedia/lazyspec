// Share the webview's background budget between cancellable, post-paint projection jobs.
import { measureBuild } from './buildTiming';

type Phase = Parameters<typeof measureBuild>[0];
interface Job { steps?: Iterator<unknown>; phase?: Phase }

const waitingForPaint = new Set<Job>();
const runnable = new Set<Job>();
let frame: number | undefined;
let cancelTask: (() => void) | undefined;

function runSlice(idle?: IdleDeadline) {
  cancelTask = undefined;
  const job = runnable.values().next().value;
  if (!job) return;
  // Reserve room in the 4 ms budget for the last indivisible unit (up to 2 ms for
  // minimap DOM queries and canvas commits). Timeouts during sustained input get 1 ms.
  const budget = job.phase === 'minimap' ? 2 : 3;
  const stop = performance.now() + (idle?.didTimeout ? 1 : budget);
  runnable.delete(job);
  const advance = () => {
    // One bounded unit always makes progress, including when an idle callback times out.
    do {
      if (!job.steps || job.steps.next().done) return;
    } while (performance.now() < stop && (!idle || idle.didTimeout || idle.timeRemaining() > 0));
    if (job.steps) runnable.add(job); // Rotate between long-running projections.
  };
  try {
    if (job.phase) measureBuild(job.phase, advance);
    else advance();
  } finally {
    queueTask();
  }
}

function queueTask() {
  if (!runnable.size || cancelTask) return;
  if (typeof window.requestIdleCallback === 'function') {
    const handle = window.requestIdleCallback(runSlice, { timeout: 64 });
    cancelTask = () => window.cancelIdleCallback(handle);
  } else {
    const handle = window.setTimeout(runSlice, 0);
    cancelTask = () => window.clearTimeout(handle);
  }
}

/** Yield after each bounded unit. Cancellation drops unpublished work, including a job awaiting its first paint. */
export function scheduleWork(steps: Iterator<unknown>, phase?: Phase): () => void {
  const job: Job = { steps, phase };
  waitingForPaint.add(job);
  frame ??= requestAnimationFrame(() => {
    frame = undefined;
    for (const waiting of waitingForPaint) runnable.add(waiting);
    waitingForPaint.clear();
    queueTask(); // A browser task after rAF lets the frame paint before any iterator advances.
  });
  return () => {
    job.steps = undefined;
    waitingForPaint.delete(job);
    runnable.delete(job);
    if (!waitingForPaint.size && frame !== undefined) {
      cancelAnimationFrame(frame);
      frame = undefined;
    }
    if (!runnable.size) {
      cancelTask?.();
      cancelTask = undefined;
    }
  };
}
