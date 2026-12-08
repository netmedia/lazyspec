// Give the browser build an isolated lifecycle and real DOM inside its host element.
import type { HostMessage, WebviewMessage } from '../protocol';
import { embeddedStyles } from './embeddedStyles';

export interface EmbeddedOptions {
  postMessage(message: WebviewMessage): void;
  imageBase: string;
  /** 'follow': a plain click follows a link and ⌘/Ctrl-click or a long press edits it (links/card.ts). Default: VS Code's rule. */
  linkClick?: 'edit' | 'follow';
}

export function createEmbeddedScope(root: HTMLElement, options: EmbeddedOptions) {
  const doc = root.ownerDocument;
  const win = doc.defaultView;
  if (!win) throw new Error('The editor requires a browser document.');
  const nativeHead = doc.head;
  if (options.linkClick) root.dataset.mdLinkClick = options.linkClick; // read through document.body (the root) in the webview
  const incoming = new EventTarget();
  const removals = new Set<() => void>();
  const timers = new Set<number>();
  const frames = new Set<number>();
  const wrappers: {
    target: EventTarget; type: string; handler: EventListenerOrEventListenerObject; run: EventListener; capture: boolean;
  }[] = [];
  let destroyed = false;

  function add(target: EventTarget, type: string, handler: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions): void {
    if (destroyed || !handler) return;
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    if (wrappers.some((entry) => entry.target === target && entry.type === type && entry.handler === handler && entry.capture === capture)) return;
    const run: EventListener = (event) => {
      if (type === 'keydown' && target === doc && event.target instanceof Node && !root.contains(event.target)) return;
      if (typeof handler === 'function') handler.call(target, event);
      else handler.handleEvent(event);
    };
    wrappers.push({ target, type, handler, run, capture });
    target.addEventListener(type, run, options);
  }

  function remove(target: EventTarget, type: string, handler: EventListenerOrEventListenerObject,
    options?: boolean | EventListenerOptions): void {
    const capture = typeof options === 'boolean' ? options : Boolean(options?.capture);
    const index = wrappers.findIndex((entry) => entry.target === target && entry.type === type && entry.handler === handler && entry.capture === capture);
    const entry = wrappers[index];
    if (!entry) return;
    target.removeEventListener(type, entry.run, capture);
    wrappers.splice(index, 1);
  }

  const head = new Proxy(nativeHead, {
    get(target, key) {
      if (key === 'append') return (...nodes: (Node | string)[]) => {
        for (const node of nodes) {
          if (node instanceof HTMLStyleElement) {
            node.textContent = embeddedStyles(node.textContent ?? '');
            root.prepend(node);
          } else if (!destroyed) {
            target.append(node);
            if (node instanceof HTMLElement && node.tagName !== 'SCRIPT') removals.add(() => node.remove());
          }
        }
      };
      return native(target, key);
    },
  });
  const document = new Proxy(doc, {
    get(target, key) {
      if (key === 'body') return root;
      if (key === 'head') return head;
      if (key === 'getElementById') return (id: string) => root.querySelector('#' + CSS.escape(id));
      if (key === 'querySelector') return root.querySelector.bind(root);
      if (key === 'addEventListener') return add.bind(null, target);
      if (key === 'removeEventListener') return remove.bind(null, target);
      return native(target, key);
    },
  });
  function scheduledTime(run: () => void, delay?: number): number {
    const id = win!.setTimeout(() => { timers.delete(id); if (!destroyed) run(); }, delay);
    timers.add(id);
    return id;
  }
  function scheduledFrame(run: FrameRequestCallback): number {
    const id = win!.requestAnimationFrame((time) => { frames.delete(id); if (!destroyed) run(time); });
    frames.add(id);
    return id;
  }
  const window = new Proxy(win, {
    get(target, key) {
      if (key === 'addEventListener') return (type: string, handler: EventListener, opts?: AddEventListenerOptions) =>
        add(type === 'message' ? incoming : target, type, handler, opts);
      if (key === 'removeEventListener') return (type: string, handler: EventListener, opts?: EventListenerOptions) =>
        remove(type === 'message' ? incoming : target, type, handler, opts);
      if (key === 'dispatchEvent') return (event: Event) => event.type === 'message'
        ? incoming.dispatchEvent(event) : target.dispatchEvent(event);
      if (key === 'setTimeout') return scheduledTime;
      if (key === 'requestAnimationFrame') return scheduledFrame;
      return native(target, key);
    },
  });

  function destroy(): void {
    destroyed = true;
    for (const entry of wrappers) entry.target.removeEventListener(entry.type, entry.run, entry.capture);
    wrappers.length = 0;
    for (const id of timers) win!.clearTimeout(id);
    for (const id of frames) win!.cancelAnimationFrame(id);
    for (const dispose of removals) dispose();
    root.replaceChildren();
  }
  return {
    document, window, destroy, scheduledTime, scheduledFrame,
    acquireVsCodeApi: () => ({ postMessage: (message: WebviewMessage) => { if (!destroyed) options.postMessage(message); } }),
    receive: (message: HostMessage) => incoming.dispatchEvent(new MessageEvent('message', { data: message })),
    resolveImage: (path: string) => /^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(path) ? path : new URL(path, options.imageBase).href,
  };
}

function native<T extends object>(target: T, key: PropertyKey): unknown {
  const value: unknown = Reflect.get(target, key, target);
  return typeof value === 'function' ? value.bind(target) : value;
}
