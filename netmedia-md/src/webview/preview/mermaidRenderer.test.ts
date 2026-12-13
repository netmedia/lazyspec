// The VS Code resource client loads the nonced bundle and removes its scratch DOM on every result.
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  document.head.querySelectorAll('script').forEach(script => script.remove());
  delete window.__mdMermaid;
});

it('loads in the webview that can resolve the resource and isolates failed drawings in a scratch container', async () => {
  vi.stubGlobal('location', { protocol: 'vscode-webview:' });
  const nonce = document.createElement('script');
  nonce.nonce = 'renderer-test';
  document.head.append(nonce);
  const editor = document.createElement('div');
  editor.id = 'editor';
  editor.dataset.mermaid = 'https://resource.invalid/dist/mermaid.js';
  document.body.append(editor);
  const { loadMermaidRenderer } = await import('./mermaidRenderer');
  const pending = loadMermaidRenderer();
  const script = document.head.querySelector<HTMLScriptElement>('script[src]')!;
  expect(script.nonce).toBe(nonce.nonce);
  expect(script.src).toBe(editor.dataset.mermaid);

  const render = vi.fn(async (_id: string, _text: string, scratch?: HTMLElement) => {
    expect(scratch?.isConnected).toBe(true);
    expect(editor.contains(scratch!)).toBe(false);
    throw new Error('incomplete diagram');
  });
  window.__mdMermaid = { initialize() {}, detectType: () => 'flowchart', render };
  script.dispatchEvent(new Event('load'));
  const renderer = await pending;
  expect(renderer.doc).toBe(document);
  await expect(renderer.mermaid.render('md-mermaid-1', 'graph TD')).rejects.toThrow('incomplete diagram');
  expect(render.mock.calls[0][2]?.isConnected).toBe(false);
});
