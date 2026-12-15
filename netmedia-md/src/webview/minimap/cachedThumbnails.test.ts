// Cache lookups for lazy diagram thumbnails, including duplicate sources and stale async work.
import { beforeEach, expect, it, vi } from 'vitest';
import { readCachedMermaidSvg } from '../preview/mermaid';
import { createCachedThumbnails } from './cachedThumbnails';
import { decodeCachedThumbnail } from './thumbnail';
import type { DiagramBox } from './measure';

vi.mock('../preview/mermaid', () => ({ readCachedMermaidSvg: vi.fn() }));
vi.mock('../preview/mermaidIdle', () => ({ whenDiagramIdle: async () => {} }));
vi.mock('./thumbnail', () => ({ decodeCachedThumbnail: vi.fn() }));

const read = vi.mocked(readCachedMermaidSvg);
const decode = vi.mocked(decodeCachedThumbnail);
const lazy: DiagramBox = { top: 100, left: 0, width: 400, height: 300, kind: 'box', svg: null, source: 'flowchart LR\nA-->B' };

beforeEach(() => {
  read.mockReset();
  decode.mockReset();
});

it('deduplicates cache misses and retries when another instance mounts', async () => {
  const ready = vi.fn();
  const thumbnails = createCachedThumbnails(ready);
  const duplicate = { ...lazy, top: 1000 };
  read.mockResolvedValue(undefined);
  thumbnails.update([lazy, duplicate]);
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  thumbnails.update([lazy, duplicate]);
  expect(decode).not.toHaveBeenCalled();
  expect(ready).not.toHaveBeenCalled();

  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const artwork = { image: new Image(), aspect: 2 };
  read.mockResolvedValue('<svg />');
  decode.mockResolvedValue(artwork);
  thumbnails.update([{ ...lazy, svg }, duplicate]);
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  expect(read).toHaveBeenCalledTimes(2);
  expect(thumbnails.lookup(lazy.source ?? '')).toBe(artwork);
});

it('discards a cache read from the previous theme and loads the replacement', async () => {
  let finish: (svg: string) => void = () => {};
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; })).mockResolvedValue('<svg id="current" />');
  const ready = vi.fn();
  const thumbnails = createCachedThumbnails(ready);
  decode.mockResolvedValue({ image: new Image(), aspect: 2 });
  thumbnails.update([lazy]);
  await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
  thumbnails.clear();
  thumbnails.update([lazy]);
  finish('<svg id="stale" />');
  await vi.waitFor(() => expect(ready).toHaveBeenCalledOnce());
  expect(decode).toHaveBeenCalledExactlyOnceWith('<svg id="current" />');
});
