// Record synchronous projection work in the benchmark harness's User Timing timeline.
const enabled = typeof location !== 'undefined' && new URLSearchParams(location.search).has('benchmark');
type Phase = 'outline' | 'toc' | 'minimap';

export function measureBuild<T>(phase: Phase, build: () => T): T {
  if (!enabled) return build();
  const name = `md:${phase}`;
  const start = performance.mark(`${name}:start`);
  try {
    return build();
  } finally {
    const end = performance.mark(`${name}:end`);
    performance.measure(name, { start: start.startTime, end: end.startTime });
  }
}
