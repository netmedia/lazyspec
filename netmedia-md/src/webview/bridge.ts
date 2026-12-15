// The webview's only channel to the host: post(), the single window 'message' listener, and request/response waiters
// (listPages → pages, listImages → images, imageAction → imageResult, getLinkInfo, checkLinks, listBacklinks, listTemplates,
// readTemplate), and track changes/blame handlers. Every other host message goes to onHostMessage's handler.
import { MAX_BYTES } from '../protocol';
import type { Backlink, HostMessage, ImageAction, ImageRef, LinkInfo, LinkTarget, PageRef, TemplateRef, WebviewMessage } from '../protocol';

declare global {
  function acquireVsCodeApi(): {
    postMessage(m: WebviewMessage): void;
    getState?(): unknown;
    setState?(state: { pendingMarkdown?: string }): void;
  };
}
const vscode = acquireVsCodeApi();
type MenuMessage = Extract<HostMessage, { type: 'changesBase' | 'changesState' }> | Extract<WebviewMessage, { type: 'changesStatus' }>;
let menuHandler: ((message: MenuMessage) => void) | undefined;
export function onChangesMenu(handler: (message: MenuMessage) => void) { menuHandler = handler; }
export function post(m: WebviewMessage) {
  if (m.type === 'changesStatus') menuHandler?.(m);
  vscode.postMessage(m);
}

export const canCheckpoint = !!vscode.setState;
export function loadCheckpoint() {
  const state = vscode.getState?.() as { pendingMarkdown?: unknown } | undefined;
  return typeof state?.pendingMarkdown === 'string' ? state.pendingMarkdown : undefined;
}
export const checkpoint = (pendingMarkdown?: string) => vscode.setState?.({ pendingMarkdown });

type Reply = { src?: string; cancelled?: boolean };
/** What the image node views and toolbar need from the host. */
export interface ImageBridge {
  listImages(): Promise<ImageRef[]>;
  action(action: ImageAction, src: string): Promise<Reply>;
}

let req = 0;
const waiters = new Map<number, (v: any) => void>();
/** Post a request and resolve on its reply, or with `fallback` after `ms` (so a picker never hangs). */
function ask<T>(msg: (id: number) => WebviewMessage, fallback: T, ms: number): Promise<T> {
  const id = ++req;
  return new Promise<T>((resolve) => {
    const t = setTimeout(() => { waiters.delete(id); resolve(fallback); }, ms);
    waiters.set(id, (v: T) => { clearTimeout(t); waiters.delete(id); resolve(v); });
    post(msg(id));
  });
}

/** "Link to page": the workspace's markdown files (empty after 15 s). */
export const listPages = () => ask<PageRef[]>((id) => ({ type: 'listPages', requestId: id }), [], 15000);

export const images: ImageBridge = {
  listImages: () => ask<ImageRef[]>((id) => ({ type: 'listImages', requestId: id }), [], 15000),
  // dialogs (open, input box, confirm) wait on the user: generous timeout
  action: (action, src) => ask<Reply>((id) => ({ type: 'imageAction', requestId: id, action, src }), { cancelled: true }, 10 * 60 * 1000),
};

/** Hover card: what a link points at (a local "missing" answer after 5 s keeps the card usable). */
export const getLinkInfo = (href: string) =>
  ask<LinkInfo>((id) => ({ type: 'getLinkInfo', requestId: id, href }), { kind: 'file', href, exists: true }, 5000);
/** Local link targets that do not exist (none after 15 s). */
export const checkLinks = (hrefs: string[]) => ask<string[]>((id) => ({ type: 'checkLinks', requestId: id, hrefs }), [], 15000);
/** Project files for the link box (markdown first). */
export const listLinkTargets = () => ask<LinkTarget[]>((id) => ({ type: 'listLinkTargets', requestId: id }), [], 15000);
/** Pages that link to this document. */
export const listBacklinks = () => ask<Backlink[]>((id) => ({ type: 'listBacklinks', requestId: id }), [], 15000);
/** `/template` picker entries. */
export const listTemplates = () => ask<TemplateRef[]>((id) => ({ type: 'listTemplates', requestId: id }), [], 15000);
/** A template's markdown (null if refused or timed out). */
export const readTemplate = (path: string) => ask<string | null>((id) => ({ type: 'readTemplate', requestId: id, path }), null, 15000);

/** Copy the document's workspace-relative path; the host answers with the toast text. */
export const copyPath = () => ask<{ ok: boolean; message: string }>((id) => ({ type: 'copyPath', requestId: id }), { ok: false, message: 'Could not copy the path' }, 5000);

export const copyClaudeReference = (from: number, to: number, hash: number) =>
  ask<{ ok: boolean; message: string }>(id => ({ type: 'copyClaudeReference', requestId: id, from, to, hash }),
    { ok: false, message: 'Could not copy the reference' }, 5000);

type Unanswered = Exclude<HostMessage, { type: 'pages' | 'pathCopied' | 'images' | 'imageResult' | 'linkInfo' | 'linksChecked' | 'backlinks' | 'templates' | 'template' | 'linkTargets' | 'changesBase' | 'changesState' | 'changesNavigate' | 'blame' }>;
type ChangesBaseMessage = Extract<HostMessage, { type: 'changesBase' }>;
type ChangesStateMessage = Extract<HostMessage, { type: 'changesState' }>;
let changesBaseHandler: ((m: ChangesBaseMessage) => void) | undefined;
let changesStateHandler: ((m: ChangesStateMessage) => void) | undefined;
let changesNavigateHandler: ((dir: 1 | -1) => void) | undefined;
export function onChangesNavigate(fn: (dir: 1 | -1) => void) { changesNavigateHandler = fn; }
export function onChangesBase(fn: (m: ChangesBaseMessage) => void) { changesBaseHandler = fn; }
export function onChangesState(fn: (m: ChangesStateMessage) => void) { changesStateHandler = fn; }

type BlameMessage = Extract<HostMessage, { type: 'blame' }>;
let blameHandler: ((m: BlameMessage) => void) | undefined;
export function onBlame(fn: (m: BlameMessage) => void) { blameHandler = fn; }

const handlers: ((m: Unanswered) => void)[] = [];
/** Start listening; replies resolve their waiters, everything else goes to the registered handlers. */
export function onHostMessage(handler: (m: Unanswered) => void) {
  handlers.push(handler);
  if (handlers.length > 1) return;
  window.addEventListener('message', (e: MessageEvent<HostMessage>) => {
    if (e.isTrusted && document.getElementById('editor')?.dataset.mode === 'drive') return;
    const m = e.data;
    if (!m || typeof m !== 'object' || typeof m.type !== 'string') return;
    if (m.type === 'changesBase' || m.type === 'changesState') menuHandler?.(m);
    if (m.type === 'pages') waiters.get(m.requestId)?.(m.pages);
    else if (m.type === 'images') waiters.get(m.requestId)?.(m.images);
    else if (m.type === 'imageResult') waiters.get(m.requestId)?.({ src: m.src, cancelled: m.cancelled });
    else if (m.type === 'linkInfo') waiters.get(m.requestId)?.(m.info);
    else if (m.type === 'linksChecked') waiters.get(m.requestId)?.(m.missing);
    else if (m.type === 'backlinks') waiters.get(m.requestId)?.(m.links);
    else if (m.type === 'templates') waiters.get(m.requestId)?.(m.templates);
    else if (m.type === 'template') waiters.get(m.requestId)?.(m.markdown);
    else if (m.type === 'pathCopied') waiters.get(m.requestId)?.({ ok: m.ok, message: m.message });
    else if (m.type === 'linkTargets') waiters.get(m.requestId)?.(m.targets);
    else if (m.type === 'blame') {
      if (typeof m.source === 'string' && m.source.length <= MAX_BYTES && Array.isArray(m.lines) &&
          m.lines.length <= MAX_BYTES && m.lines.every(line => line && Number.isSafeInteger(line.line) && line.line > 0 &&
            (line.commit === null || (typeof line.commit === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(line.commit))) &&
            typeof line.author === 'string' && typeof line.date === 'string' && typeof line.summary === 'string')) blameHandler?.(m);
    }
    else if (m.type === 'changesBase') changesBaseHandler?.(m);
    else if (m.type === 'changesState') changesStateHandler?.(m);
    else if (m.type === 'changesNavigate') changesNavigateHandler?.(m.dir);
    else handlers.forEach(fn => fn(m));
  });
}
