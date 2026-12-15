// Reads and decodes SVGs for diagrams that have no mounted artwork. One idle lookup at a time.
import { readCachedMermaidSvg } from '../preview/mermaid';
import { whenDiagramIdle } from '../preview/mermaidIdle';
import type { DiagramBox } from './measure';
import { decodeCachedThumbnail, type CachedThumbnail, type CachedThumbnailLookup } from './thumbnail';

interface Entry { source: string; thumbnail?: CachedThumbnail }

export function createCachedThumbnails(onReady: () => void) {
  const entries = new Map<string, Entry>();
  const pending = new Set<Entry>();
  let mounted = new Set<string>();
  let busy = false;

  async function load() {
    if (busy || !pending.size) return;
    busy = true;
    try {
      for (const entry of pending) {
        await whenDiagramIdle();
        if (!pending.delete(entry)) continue;
        const svg = await readCachedMermaidSvg(entry.source).catch(() => undefined);
        if (!svg || entries.get(entry.source) !== entry) continue;
        await whenDiagramIdle();
        if (entries.get(entry.source) !== entry) continue;
        const thumbnail = await decodeCachedThumbnail(svg).catch(() => undefined);
        if (!thumbnail) continue;
        // Decoding may finish during a new scroll gesture. Wait before requesting a repaint.
        await whenDiagramIdle();
        if (entries.get(entry.source) !== entry) continue;
        entry.thumbnail = thumbnail;
        onReady();
      }
    } finally { busy = false; }
  }

  function update(diagrams: readonly DiagramBox[]) {
    const sources = new Set<string>();
    const nowMounted = new Set<string>();
    for (const { svg, source } of diagrams) {
      if (!source) continue;
      (svg ? nowMounted : sources).add(source);
    }
    for (const source of sources) {
      const previous = entries.get(source);
      // Another instance of this diagram may just have filled the cache.
      if (previous?.thumbnail || (previous && !(nowMounted.has(source) && !mounted.has(source)))) continue;
      if (previous) pending.delete(previous);
      const entry = { source };
      entries.set(source, entry);
      pending.add(entry);
    }
    mounted = nowMounted;
    for (const [source, entry] of entries) if (!sources.has(source)) {
      entries.delete(source);
      pending.delete(entry);
    }
    void load();
  }

  const lookup: CachedThumbnailLookup = source => entries.get(source)?.thumbnail;
  return {
    lookup,
    update,
    clear() { entries.clear(); pending.clear(); mounted.clear(); },
  };
}
