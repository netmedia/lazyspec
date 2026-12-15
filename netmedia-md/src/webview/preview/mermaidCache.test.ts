// The persistent SVG boundary matches strict Mermaid output and keys exact render inputs.
import { expect, it } from 'vitest';
import { cachedDiagram, mermaidCacheKey, restoreDiagram, storeDiagram } from './mermaidCache';

const id = 'md-mermaid-12';
const drawing = { id, svg: `<svg id="${id}" viewBox="0 0 42 17"><text dominant-baseline="middle">Label</text></svg>` };

it('reuses finished drawings in memory when persistent storage is unavailable', async () => {
  const key = mermaidCacheKey('graph TD\n A-->B', 'dark');
  await storeDiagram(key, drawing);
  expect(await cachedDiagram(key)).toEqual(drawing);
  expect(await cachedDiagram(mermaidCacheKey('graph TD\n A-->B', 'print'))).toBeUndefined();
  expect(await cachedDiagram(mermaidCacheKey('graph TD\n A-->C', 'dark'))).toBeUndefined();
});

it('restores a single SVG with the renderer id and strips executable markup from storage', () => {
  expect(restoreDiagram(drawing)).toEqual(drawing);
  const svg = drawing.svg.replace('<text', '<script>test()</script><text onclick="test()"');
  expect(restoreDiagram({ id, svg })).toEqual(drawing);
  expect(restoreDiagram({ id, svg: drawing.svg + '<img>' })).toBeUndefined();
  expect(restoreDiagram({ id: 'md-mermaid-1', svg: drawing.svg })).toBeUndefined();
  expect(restoreDiagram({ id, svg: 'x'.repeat(1024 * 1024 + 1) })).toBeUndefined();
});

it('evicts the oldest session entries', async () => {
  for (let i = 0; i < 32; ++i) await storeDiagram('diagram' + i, drawing);
  await cachedDiagram('diagram0');
  await storeDiagram('diagram32', drawing);
  expect(await cachedDiagram('diagram1')).toBeUndefined();
  expect(await cachedDiagram('diagram0')).toEqual(drawing);
});

it('restores curved connectors for an editor opened from cached artwork', async () => {
  const { enableCachedConnectors } = await import('./mermaidConnector');
  enableCachedConnectors();
  const path = window.__mdMermaidConnector?.([{ x: 0, y: 0 }, { x: 20, y: 30 }, { x: 45, y: 10 }], 'basis');
  expect(path).toContain('C');
  delete window.__mdMermaidConnector;
});
