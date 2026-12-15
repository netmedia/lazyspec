// The lazy Mermaid bundle measures in a nonce-authorized child document and yields between palettes.
import { afterEach, expect, it, vi } from 'vitest';

vi.hoisted(() => { vi.stubGlobal('acquireVsCodeApi', () => ({ postMessage() {} })); });

afterEach(() => {
  document.body.replaceChildren();
  document.querySelectorAll('[data-test-mermaid]').forEach(node => node.remove());
  delete window.__mdMermaidConnector;
  vi.unstubAllGlobals();
});

it('loads once in the measurement frame, serializes draws and clears scratch nodes after a failure', async () => {
  const ticks: (() => void)[] = [];
  vi.stubGlobal('requestIdleCallback', (callback: () => void) => ticks.push(callback));
  const nonce = document.createElement('script');
  nonce.nonce = 'test-nonce';
  nonce.dataset.testMermaid = '';
  document.head.append(nonce);
  const editor = document.createElement('div');
  editor.id = 'editor';
  editor.dataset.mermaid = './dist/mermaid.js';
  document.body.append(editor);

  const { renderMermaid } = await import('./mermaid');
  const first = renderMermaid('sequenceDiagram\n  A->>B: first', 'light');
  const second = renderMermaid('classDiagram\n  class Second', 'print');
  const tick = async () => {
    await vi.waitFor(() => expect(ticks).toHaveLength(1));
    ticks.shift()!();
  };
  await tick();
  await vi.waitFor(() => expect(document.querySelector('iframe')).toBeTruthy());
  const frame = document.querySelector('iframe')!;
  expect(editor.contains(frame)).toBe(false);
  const doc = frame.contentDocument!;
  const script = doc.querySelector('script')!;
  expect(script.nonce).toBe(nonce.nonce);
  expect(script.src).toBe(new URL('./dist/mermaid.js', document.baseURI).href);
  expect(document.querySelector('script[src]')).toBeNull();

  const initialize = vi.fn();
  let finish!: () => void;
  const render = vi.fn(async (id: string, text: string) => {
    const scratch = doc.createElement('div');
    scratch.id = 'd' + id;
    doc.body.append(scratch);
    if (text.startsWith('sequenceDiagram')) {
      await new Promise<void>(resolve => { finish = resolve; });
      throw new doc.defaultView!.Error('bad diagram');
    }
    return { svg: `<svg id="${id}" viewBox="0 0 42 17"></svg>` };
  });
  const win = frame.contentWindow!;
  win.__mdMermaid = { initialize, detectType: () => 'class', render };
  win.__mdMermaidConnector = () => 'M1,1';
  script.dispatchEvent(new Event('load'));
  await tick(); // font setup and configuration have finished
  await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
  expect(ticks).toHaveLength(0);
  expect(window.__mdMermaidConnector).toBe(win.__mdMermaidConnector);
  finish();
  expect(await first).toEqual({ error: 'bad diagram' });
  expect(doc.body.childElementCount).toBe(0);
  await tick();
  await tick(); // enter the renderer after configuration
  await tick(); // give the page a turn between the renderer and the finished SVG
  const result = await second;
  expect(result.svg).toContain('viewBox="0 0 42 17"');
  expect(initialize).toHaveBeenCalledTimes(2);
  expect(initialize.mock.calls.every(([c]) => c.securityLevel === 'strict')).toBe(true);
  expect(doc.body.childElementCount).toBe(0);
  expect(document.querySelectorAll('iframe')).toHaveLength(1);

  const cached = renderMermaid('classDiagram\n  class Second', 'print');
  await tick();
  expect((await cached).svg).not.toBe(result.svg); // each mount gets fresh references
  expect(render).toHaveBeenCalledTimes(2);
});

it('waits for scrolling to settle and cancels work for diagrams that leave the viewport', async () => {
  const { watchDiagramArrival } = await import('./mermaid');
  vi.useFakeTimers();
  let intersect!: (entries: { isIntersecting: boolean }[]) => void;
  const disconnect = vi.fn();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof intersect) { intersect = callback; }
    observe() {}
    disconnect = disconnect;
  });
  const reveal = vi.fn();
  const stop = watchDiagramArrival(document.createElement('div'), reveal);
  try {
    document.body.setAttribute('data-md-page-scrolling', '');
    intersect([{ isIntersecting: true }]);
    vi.advanceTimersByTime(200);
    expect(reveal).not.toHaveBeenCalled();
    intersect([{ isIntersecting: false }]);
    document.body.removeAttribute('data-md-page-scrolling');
    vi.advanceTimersByTime(200);
    expect(reveal).not.toHaveBeenCalled();
    intersect([{ isIntersecting: true }]);
    expect(reveal).toHaveBeenCalledOnce();
  } finally { stop(); document.body.removeAttribute('data-md-page-scrolling'); vi.useRealTimers(); }
  expect(disconnect).toHaveBeenCalledOnce();
});
