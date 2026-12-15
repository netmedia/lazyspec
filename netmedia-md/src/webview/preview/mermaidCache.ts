// Keeps finished diagrams in memory and in the webview origin's IndexedDB across panel closes.
// The draft checkpoint belongs to the editor bridge and has a different lifetime.
import DOMPurify from 'dompurify';
import { version as mermaidVersion } from 'mermaid/package.json';
import { version as extensionVersion } from '../../../package.json';

interface Drawing { id: string; svg: string }
const LIMIT = 32;
const MAX_CHARS = 1024 * 1024; // At most 64 MiB of UTF-16 SVGs per store.
const STORE = 'drawings';
const memory = new Map<string, Drawing>();
let opening: Promise<IDBDatabase | undefined> | undefined;

// Increment the format when changing the drawing, sanitizer or post-processing.
export const mermaidCacheKey = (source: string, appearance: string) => JSON.stringify([1, extensionVersion, mermaidVersion, appearance, source]);

function database(): Promise<IDBDatabase | undefined> {
  return opening ??= new Promise(resolve => {
    try {
      const request = indexedDB.open('netmedia.md.mermaid', 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE).createIndex('created', 'created');
      request.onerror = request.onblocked = () => resolve(undefined);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = undefined; };
        resolve(db);
      };
    } catch { resolve(undefined); } // Private storage may be unavailable.
  });
}

// A diagram tab can open the cache while the host is still sending its first block.
export function preloadDiagramCache() {
  if (!document.body.classList.contains('md-embedded')) void database();
}

async function diskKey(key: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return new Uint8Array(digest); // Fixed-size IDB key, independent of document length.
}

function remember(key: string, value: Drawing) {
  memory.delete(key);
  memory.set(key, value);
  if (memory.size > LIMIT) memory.delete(memory.keys().next().value!);
}

export function restoreDiagram(value: unknown): Drawing | undefined {
  if (!value || typeof value !== 'object' || !('id' in value) || !('svg' in value)) return;
  const { id, svg } = value;
  if (typeof id !== 'string' || !/^md-mermaid-\d+$/.test(id) || typeof svg !== 'string' || svg.length > MAX_CHARS) return;
  // Match Mermaid's strict-mode serializer before sending persisted markup to any viewer.
  const clean = DOMPurify.sanitize(svg, {
    ADD_TAGS: ['foreignobject'], ADD_ATTR: ['dominant-baseline'], HTML_INTEGRATION_POINTS: { foreignobject: true },
    RETURN_DOM_FRAGMENT: true,
  });
  if (!clean) return;
  const root = clean.firstElementChild;
  if (clean.childElementCount === 1 && root?.namespaceURI === 'http://www.w3.org/2000/svg' && root.localName === 'svg' && root.id === id) {
    return { id, svg: root.outerHTML };
  }
}

export async function cachedDiagram(key: string, beforeRestore?: () => Promise<void>): Promise<Drawing | undefined> {
  const hit = memory.get(key);
  if (hit) { remember(key, hit); return hit; }
  if (document.body.classList.contains('md-embedded')) return;
  try {
    const db = await database();
    if (!db) return;
    const hash = await diskKey(key);
    const value = await new Promise<unknown>((resolve, reject) => {
      const read = db.transaction(STORE).objectStore(STORE).get(hash);
      read.onsuccess = () => resolve(read.result);
      read.onerror = () => reject(read.error);
    });
    if (!value) return;
    await beforeRestore?.();
    const drawing = restoreDiagram(value);
    if (drawing) remember(key, drawing);
    return drawing;
  } catch { return; }
}

export async function storeDiagram(key: string, drawing: Drawing): Promise<void> {
  if (drawing.svg.length > MAX_CHARS || key.length > MAX_CHARS) return;
  remember(key, drawing);
  if (document.body.classList.contains('md-embedded')) return;
  try {
    const db = await database();
    if (!db) return;
    const hash = await diskKey(key);
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.put({ ...drawing, created: Date.now() }, hash);
    const count = store.count();
    count.onsuccess = () => {
      let excess = count.result - LIMIT;
      if (excess <= 0) return;
      const oldest = store.index('created').openKeyCursor();
      oldest.onsuccess = () => {
        const cursor = oldest.result;
        if (!cursor) return;
        store.delete(cursor.primaryKey);
        if (--excess > 0) cursor.continue();
      };
    };
    await new Promise<void>(resolve => { tx.oncomplete = tx.onabort = () => resolve(); });
  } catch { /* A storage failure leaves the session cache usable. */ }
}
