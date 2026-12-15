// Verify the browser scheduler's paint boundary, shared budget, cancellation and timer fallback.
import { afterEach, expect, it, vi } from 'vitest';
import { scheduleWork } from './deferredWork';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function harness() {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] });
  let time = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  let pending: IdleRequestCallback | undefined;
  vi.stubGlobal('requestIdleCallback', (callback: IdleRequestCallback) => {
    expect(pending).toBeUndefined(); // All projections share one pending browser task.
    pending = callback;
    return 1;
  });
  vi.stubGlobal('cancelIdleCallback', () => { pending = undefined; });
  return {
    work: (ms: number) => { time += ms; },
    frame: () => vi.advanceTimersToNextFrame(),
    idle: (available = 10) => {
      expect(pending).toBeTypeOf('function');
      const callback = pending!;
      pending = undefined;
      callback({ didTimeout: available === 0, timeRemaining: () => available });
    },
    pending: () => !!pending,
  };
}

it('allows a paint and input before building, shares the budget, and produces the synchronous result', () => {
  const browser = harness();
  const source = ['One', 'Two', 'Three', 'Four', 'Five'];
  const expected = source.map(text => text.toUpperCase());
  const outline: string[] = [], toc: string[] = [];
  function* build(target: string[]) {
    for (const text of source) {
      target.push(text.toUpperCase());
      browser.work(1.5);
      yield;
    }
  }
  scheduleWork(build(outline), 'outline');
  scheduleWork(build(toc), 'toc');
  expect(browser.pending()).toBe(false);
  browser.frame();
  expect(outline).toEqual([]);
  expect(toc).toEqual([]);
  browser.idle();
  expect(outline).toEqual(expected.slice(0, 2));
  expect(toc).toEqual([]);
  browser.idle();
  expect(toc).toEqual(expected.slice(0, 2));
  // This unit already exhausts the shorter timeout budget.
  browser.idle(0);
  expect(outline).toEqual(expected.slice(0, 3));
  while (browser.pending()) browser.idle();
  expect(outline).toEqual(expected);
  expect(toc).toEqual(expected);
});

it('makes progress in short slices even during sustained input with no idle time', () => {
  const browser = harness();
  let count = 0;
  function* build() {
    while (count < 12) {
      count++;
      browser.work(0.25);
      yield;
    }
  }
  scheduleWork(build());
  browser.frame();
  browser.idle(0);
  expect(count).toBe(4);
  while (browser.pending()) browser.idle(0);
  expect(count).toBe(12);
});

it('leaves room for an indivisible minimap layout read or canvas commit', () => {
  const browser = harness();
  let count = 0;
  function* build() {
    while (count < 4) {
      count++;
      browser.work(1);
      yield;
    }
  }
  scheduleWork(build(), 'minimap');
  browser.frame();
  browser.idle();
  expect(count).toBe(2);
  while (browser.pending()) browser.idle();
  expect(count).toBe(4);
});

it('cancels work before paint, during a build, and while waiting to resume', () => {
  const browser = harness();
  const visited: string[] = [];
  function* build(name: string) {
    visited.push(name);
    browser.work(4);
    yield;
    visited.push(name);
  }
  scheduleWork(build('before'))();
  browser.frame();
  expect(browser.pending()).toBe(false);
  let cancelDuring: () => void;
  function* during() {
    visited.push('during');
    cancelDuring();
    yield;
    visited.push('stale');
  }
  cancelDuring = scheduleWork(during());
  const cancelAfter = scheduleWork(build('after'));
  browser.frame();
  browser.idle();
  browser.idle();
  cancelAfter();
  expect(browser.pending()).toBe(false);
  expect(visited).toEqual(['during', 'after']);
});

it('runs the same post-paint work on a timer when idle callbacks are unavailable', () => {
  const browser = harness();
  vi.stubGlobal('requestIdleCallback', undefined);
  const visit = vi.fn();
  function* build() { visit(); }
  scheduleWork(build());
  browser.frame();
  expect(visit).not.toHaveBeenCalled();
  vi.runOnlyPendingTimers();
  expect(visit).toHaveBeenCalledOnce();
});
