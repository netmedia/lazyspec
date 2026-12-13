// Decode a small, still copy of the rendered SVG, never Mermaid source or live editor controls.
interface Thumbnail { aspect: number; image?: HTMLImageElement }
export type ThumbnailLookup = (svg: SVGSVGElement, sizeKey?: string) => Thumbnail | undefined;
export type CachedThumbnail = Required<Thumbnail>;
export type CachedThumbnailLookup = (source: string) => CachedThumbnail | undefined;

interface Cached {
  observer: MutationObserver;
  entry?: Thumbnail;
  version?: string;
}

const MAX_NODES = 4000;
const MAX_CHARS = 256_000;
const PER_FRAME = 2;

// Bound the work before cloning or serializing. Walk incrementally, stopping at the limit.
function tooLarge(svg: SVGSVGElement): boolean {
  const walker = document.createTreeWalker(svg, NodeFilter.SHOW_ALL);
  let nodes = 0, chars = 0;
  for (let node: Node | null = svg; node; node = walker.nextNode()) {
    if (++nodes > MAX_NODES) return true;
    chars += node.nodeName.length + (node.nodeValue?.length ?? 0);
    if (node instanceof Element) {
      for (const attr of node.attributes) {
        chars += attr.name.length + attr.value.length;
        if (chars > MAX_CHARS) return true;
      }
    }
    if (chars > MAX_CHARS) return true;
  }
  return false;
}

function thumbnailSource(svg: SVGSVGElement, width: number, height: number): string {
  for (const key of ['width', 'height', 'max-width', 'max-height']) svg.style.removeProperty(key);
  const scale = Math.min(1, 512 / Math.max(width, height));
  svg.setAttribute('width', String(Math.max(1, Math.round(width * scale))));
  svg.setAttribute('height', String(Math.max(1, Math.round(height * scale))));
  for (const overlay of svg.querySelectorAll('.md-dg-hit, .md-dg-wire-preview')) overlay.remove();
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = '* { animation: none !important; transition: none !important; }';
  svg.append(style);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg));
}

/** Cached markup comes from the preview's SVG cache. Keep it detached and use it only as an image. */
export async function decodeCachedThumbnail(markup: string): Promise<CachedThumbnail | undefined> {
  if (markup.length > MAX_CHARS) return;
  const svg = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  if (!(svg instanceof SVGSVGElement) || tooLarge(svg)) return;
  const [x, y, width, height] = svg.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number) ?? [];
  if (![x, y, width, height].every(Number.isFinite) || !(width > 0 && height > 0)) return;
  const image = new Image();
  image.src = thumbnailSource(svg, width, height);
  try { await image.decode(); } catch { return; }
  return { image, aspect: width / height };
}

export function createThumbnails(onReady: () => void) {
  const cache = new WeakMap<SVGSVGElement, Cached>();
  let theme = 0;
  let remaining = PER_FRAME;
  let deferred = false;
  const lookup: ThumbnailLookup = (svg, sizeKey = '') => {
    const bounds = svg.viewBox?.baseVal;
    if (!bounds || ![bounds.width, bounds.height].every(v => Number.isFinite(v) && v > 0)) return;
    const version = `${theme}:${bounds.width}:${bounds.height}:${sizeKey}`;
    let cached = cache.get(svg);
    // Mutations may precede delivery of the observer callback (including during a synchronous repaint).
    if (cached?.observer.takeRecords().length) cached.entry = undefined;
    if (cached?.entry && cached.version === version) return cached.entry;

    if (!remaining) {
      if (!deferred) { deferred = true; queueMicrotask(onReady); }
      return;
    }
    if (!cached) {
      const state: Cached = { observer: new MutationObserver(() => {
        state.entry = undefined;
        onReady();
      }) };
      state.observer.observe(svg, { subtree: true, childList: true, characterData: true, attributes: true });
      cache.set(svg, cached = state);
    }
    remaining--;
    const entry: Thumbnail = { aspect: bounds.width / bounds.height };
    cached.entry = entry;
    cached.version = version;
    if (tooLarge(svg)) return entry; // Cache the neutral placeholder too.

    const computed = getComputedStyle(svg);
    const copy = svg.cloneNode(true) as SVGSVGElement;
    copy.style.color = computed.color;
    copy.style.fontFamily = computed.fontFamily;
    const image = new Image();
    const state = cached;
    const renderTheme = theme;
    image.onload = () => {
      if (state.entry !== entry || theme !== renderTheme) return;
      if (state.observer.takeRecords().length) state.entry = undefined;
      else entry.image = image;
      onReady();
    };
    image.src = thumbnailSource(copy, bounds.width, bounds.height);
    return entry;
  };
  return Object.assign(lookup, {
    beginFrame() { remaining = PER_FRAME; deferred = false; },
    invalidateTheme() { theme++; },
  });
}
