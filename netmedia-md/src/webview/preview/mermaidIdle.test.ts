// The render queue rechecks user activity and the deadline at the actual start of layout.
import { afterEach, expect, it, vi } from 'vitest';
import { observeDiagramInput, whenDiagramIdle } from './mermaidIdle';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('requires 300 ms of quiet even when input resumes after an idle callback was requested', async () => {
  vi.useFakeTimers();
  let idle!: (deadline: IdleDeadline) => void;
  vi.stubGlobal('requestIdleCallback', (callback: typeof idle) => { idle = callback; });
  observeDiagramInput();
  const ready = vi.fn();
  const run = whenDiagramIdle().then(ready);
  window.dispatchEvent(new Event('wheel'));
  idle({ didTimeout: false, timeRemaining: () => 10 });
  await vi.advanceTimersByTimeAsync(250);
  window.dispatchEvent(new Event('keydown'));
  await vi.advanceTimersByTimeAsync(299);
  expect(ready).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  idle({ didTimeout: false, timeRemaining: () => 1 });
  await Promise.resolve();
  expect(ready).not.toHaveBeenCalled();
  idle({ didTimeout: false, timeRemaining: () => 8 });
  await run;
  expect(ready).toHaveBeenCalledOnce();
});
