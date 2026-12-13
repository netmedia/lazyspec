// Loads the nonce-authorized Mermaid bundle and prepares its SVG measurement document.
export interface Mermaid {
  initialize(config: Record<string, unknown>): void;
  detectType(source: string): string;
  render(id: string, text: string, container?: HTMLElement): Promise<{ svg: string }>;
}
declare global { interface Window { __mdMermaid?: Mermaid } }

// Only valid while webview.js itself is executing, so read it at load time.
const NONCE = (document.currentScript as HTMLScriptElement | null)?.nonce || document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce || '';

type Renderer = { mermaid: Mermaid; doc: Document };
let loading: Promise<Renderer> | undefined;
const frameStyle = 'position:fixed;inset:0 auto auto 0;width:100vw;height:100vh;border:0;visibility:hidden;pointer-events:none;contain:strict';

function loadScript(doc: Document, url: string): Promise<Mermaid> {
  return new Promise((resolve, reject) => {
    const script = doc.createElement('script');
    if (NONCE) script.nonce = NONCE;
    script.src = url;
    script.onload = () => {
      const library = doc.defaultView?.__mdMermaid;
      if (library) resolve(library);
      else reject(new Error('Mermaid renderer is not available.'));
    };
    script.onerror = () => reject(new Error('Mermaid renderer failed to load.'));
    doc.head.append(script);
  });
}

// VS Code's resource service worker serves the editor document. Nested frames do not have its
// registered webview client ID. Its nonce-authorized script must load in the editor itself.
async function hostRenderer(url: string): Promise<Renderer> {
  const library = await loadScript(document, url);
  return { doc: document, mermaid: {
    initialize: config => library.initialize(config),
    detectType: source => library.detectType(source),
    async render(id, text) {
      const scratch = document.createElement('div');
      scratch.style.cssText = frameStyle;
      document.body.append(scratch);
      try { return await library.render(id, text, scratch); }
      finally { scratch.remove(); }
    },
  } };
}

let measurementFrame: HTMLIFrameElement | undefined;

export function measurementDocument(): Document {
  if (measurementFrame?.contentDocument) return measurementFrame.contentDocument;
  const frame = document.createElement('iframe');
  frame.tabIndex = -1;
  frame.inert = true;
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = frameStyle;
  document.body.append(frame);
  measurementFrame = frame;
  if (!frame.contentDocument) throw new Error('Mermaid measurement document is not available.');
  return frame.contentDocument;
}

async function createRenderer(): Promise<Renderer> {
  const resource = document.getElementById('editor')?.dataset.mermaid || document.body.dataset.mermaid;
  if (!resource) throw new Error('Mermaid renderer is not available.');
  const url = new URL(resource, document.baseURI).href;
  if (location.protocol === 'vscode-webview:') return hostRenderer(url);
  const doc = measurementDocument();
  try {
    const mermaid = await loadScript(doc, url);
    window.__mdMermaidConnector = doc.defaultView?.__mdMermaidConnector;
    return { mermaid, doc };
  } catch (error) {
    measurementFrame?.remove();
    measurementFrame = undefined;
    // Browser-hosted VS Code uses HTTPS with the same service-worker resource delivery.
    if (navigator.serviceWorker?.controller) return hostRenderer(url);
    throw error;
  }
}

export function loadMermaidRenderer(): Promise<Renderer> {
  return loading ??= createRenderer().catch((error: unknown) => { loading = undefined; throw error; });
}

// Only the font faces belong in the measurement document. Editor selectors
// (especially body:has(...)) would make every scratch SVG mutation expensive.
const prepared = new WeakMap<Document, WeakSet<CSSStyleSheet>>();
export async function prepareFonts(doc: Document, family: string, text: string) {
  const copied = prepared.get(doc) ?? new WeakSet<CSSStyleSheet>();
  prepared.set(doc, copied);
  for (const style of doc === document ? [] : document.head.querySelectorAll('style')) {
    const sheet = style.sheet;
    if (!sheet || copied.has(sheet)) continue;
    const faces = Array.from(sheet.cssRules).filter(rule => rule.type === CSSRule.FONT_FACE_RULE);
    if (faces.length) {
      const fonts = doc.createElement('style');
      fonts.textContent = faces.map(rule => rule.cssText).join('\n');
      doc.head.append(fonts);
    }
    copied.add(sheet);
  }
  await doc.fonts?.load(`16px ${family}`, text).catch(() => { /* use the same fallback fonts as the page */ });
}
