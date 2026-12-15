// Gates an indivisible editor-thread Mermaid stage on a quiet input interval and a usable idle deadline.
const QUIET_MS = 300;
let activeAt = -Infinity;
let observing = false;

export function observeDiagramInput() {
  if (observing) return;
  observing = true;
  const activity = () => { activeAt = performance.now(); };
  for (const event of ['scroll', 'wheel', 'touchmove', 'pointerdown', 'keydown', 'input']) {
    window.addEventListener(event, activity, { passive: true, capture: true });
  }
}

export function whenDiagramIdle(): Promise<void> {
  observeDiagramInput();
  return new Promise(resolve => {
    function schedule() {
      const delay = QUIET_MS - (performance.now() - activeAt);
      if (delay > 0) { setTimeout(schedule, Math.ceil(delay)); return; }
      if (typeof requestIdleCallback === 'function') requestIdleCallback(deadline => {
        if (performance.now() - activeAt < QUIET_MS || deadline.timeRemaining() < 4) schedule();
        else resolve();
      });
      else setTimeout(() => { if (performance.now() - activeAt < QUIET_MS) schedule(); else resolve(); }, 0);
    }
    schedule();
  });
}
