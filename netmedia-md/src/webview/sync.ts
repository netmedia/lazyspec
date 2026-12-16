// Document sync with the host: apply `update`s (applyMarkdown), debounce and flush edits (incremental, minimal-diff
// serialize against the loaded source, post `edit`), scroll → source line mapping, link clicks, the source shortcut,
// and image paste / drop / upload.
import type { Editor, EditorEvents } from '@tiptap/core';
import type { EditorView } from '@tiptap/pm/view';
import type { Slice } from '@tiptap/pm/model';
import { isReadingPosition } from '../shared/readingPosition';
import { DEBOUNCE_MS, MAX_BYTES } from '../protocol';
import { canCheckpoint, checkpoint, loadCheckpoint, onHostMessage, post } from './bridge';
import { composeBody, detectEol, parse, prepareSourceMap, sourceMap, splitFrontmatter, withEol } from './markdown/markdown';
import type { SourceMap } from './markdown/markdown';
import { DraftBody } from './markdown/draftBody';
import { setImageBase } from './markdown/nodes/images';
import { applyPaneLayout, applySettings } from './settings';
import { runPageAction } from './pageActions';
import { showDocPath } from './pathBar';
import type { Reader } from './reading/reader';
import { revealReadingPosition, visibleBlockIndex } from './reading/anchors';
import { toast } from './toast';
import { diskChangeBanner } from './merge/banner';
import { conflictCard } from './merge/card';
import { preserveMergeSelection } from './merge/selection';
import { navigateChanges } from './changes/types';
import { mountExternalFlash } from './external/flash';
import { matchesShortcut } from './shortcuts';
import { revealExactLine } from './revealLine';
export { setChangesNavigator } from './changes/types';

let editor: Editor;
let showProps: (frontmatter: string) => void;
let frontmatter = '';
let loadedBody = ''; // original line endings, including mixed-EOL files
let source: SourceMap | undefined; // the body the editor was loaded from: untouched blocks keep its bytes
let draftBody: DraftBody | undefined;
let eol: '\n' | '\r\n' = '\n';
let lastSent: string | undefined;
let baseVersion = 0; // version of the last host `update` this view applied
let timer: ReturnType<typeof setTimeout> | undefined;
let applying = false;
export const isApplyingMarkdown = () => applying;
let imgReq = 0;
let revision = 0;
let acknowledged = 0;
let pendingCheckpoint = loadCheckpoint();
let nextRecovery = 0;
let recovery: { requestId: number; markdown: string } | undefined;
let checkpointQueued = false;

function recordCheckpoint(markdown?: string) {
  if (pendingCheckpoint === markdown) return;
  if (markdown !== undefined && markdown.length > 4 * MAX_BYTES) return;
  pendingCheckpoint = markdown;
  checkpoint(markdown);
}

function recover(markdown: string) {
  recordCheckpoint(markdown);
  recovery = { requestId: ++nextRecovery, markdown };
  post({ type: 'recoverDraft', ...recovery });
}

function queueCheckpoint() {
  if (checkpointQueued || !canCheckpoint || lastSent === undefined) return;
  checkpointQueued = true;
  queueMicrotask(() => {
    checkpointQueued = false;
    const markdown = currentMarkdown();
    if (markdown !== lastSent || acknowledged < revision) recordCheckpoint(markdown);
    else recordCheckpoint();
  });
}
interface ImageBatch {
  from: number;
  to: number;
  original: Slice;
  valid: boolean;
  remaining: number;
  paths: (string | undefined)[];
}
const batches = new Set<ImageBatch>();
const uploads = new Map<number, { batch: ImageBatch; index: number }>();
let blockLines: number[] | undefined; // cached start line of every top-level block

/** Full document text as the host should see it: only changed top-level blocks are re-serialized. */
function currentMarkdown(): string {
  if (source?.doc === editor.state.doc) return frontmatter + loadedBody;
  return frontmatter + (draftBody?.read(editor.state.doc) ?? withEol(composeBody(editor.state.doc, source).text, eol));
}

/** Current source with visual block starts. Reviewing an unchanged page never posts an edit. */
export function sourceProjection() {
  const { text, starts } = composeBody(editor.state.doc, source);
  return { body: text, starts, prefix: frontmatter.length, crlf: eol === '\r\n',
    source: frontmatter + withEol(text, eol), flush };
}

// Serializing only changed blocks keeps a flush ~1 ms on a 5,000-line document, so it runs right in the debounce timer.
// (requestIdleCallback was measured: no gain, and it delayed `edit` up to its timeout when the thread never idled.)
function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (lastSent === undefined) return;
  const md = currentMarkdown();
  if (md === lastSent) return;
  lastSent = md;
  recordCheckpoint(md);
  post({ type: 'edit', markdown: md, baseVersion, revision: ++revision });
}

export function recoverFrontmatter(text: string) {
  post({ type: 'recoverDraft', markdown: text + withEol(composeBody(editor.state.doc, source).text, eol) });
}

export function showSourceBeside() {
  flush();
  post({ type: 'showSource', line: visibleSourceLine() });
}

function applyMarkdown(md: string) {
  const parts = splitFrontmatter(md);
  frontmatter = parts.frontmatter;
  eol = detectEol(md);
  showProps(frontmatter);
  const { from, to } = editor.state.selection;
  const body = parts.body.replace(/\r\n/g, '\n');
  applying = true;
  // same parse path as toMarkdown (collects reference definitions first)
  try {
    editor.chain().setMeta('addToHistory', false).setContent(parse(body), { emitUpdate: false }).run();
  } finally {
    applying = false;
  }
  loadedBody = parts.body;
  source = sourceMap(body, editor.state.doc); // after setContent's appended transactions (e.g. the trailing paragraph)
  blockLines = undefined;
  draftBody = new DraftBody(source, eol);
  prepareScrollIndex(source);
  const max = editor.state.doc.content.size;
  try {
    editor.commands.setTextSelection({ from: Math.min(from, max), to: Math.min(to, max) });
  } catch {
    /* selection no longer valid */
  }
}

/** Editor `onUpdate`: a user change; schedule the debounced flush. */
export function onEditorUpdate({ editor: updated, transaction }: EditorEvents['update']) {
  if (applying) return;
  draftBody?.update(transaction, updated.state.doc);
  blockLines = undefined;
  clearTimeout(timer);
  timer = setTimeout(flush, DEBOUNCE_MS);
  queueCheckpoint();
}

/** Properties editor: replace the frontmatter text (incl. `---` fences and trailing newline) and flush now. */
export function setFrontmatter(text: string) {
  if (eol === '\r\n' && !text.includes('\r')) text = withEol(text, eol); // a new block written as LF in a CRLF doc
  if (text === frontmatter) return;
  frontmatter = text;
  blockLines = undefined;
  clearTimeout(timer);
  flush();
}

function finishImage(requestId: number, path?: string) {
  const upload = uploads.get(requestId);
  if (!upload) return;
  uploads.delete(requestId);
  const { batch, index } = upload;
  batch.paths[index] = path;
  if (--batch.remaining) return;
  batches.delete(batch);
  const paths = batch.paths.filter((value): value is string => !!value);
  if (paths.length < batch.paths.length) toast('Some images could not be saved.');
  if (!paths.length) return;
  if (!editor.isEditable || !batch.valid || !batch.original.eq(editor.state.doc.slice(batch.from, batch.to)) ||
      !editor.commands.insertContentAt({ from: batch.from, to: batch.to }, paths.map((src) => ({
        type: 'image', attrs: { src },
      })), { updateSelection: false })) {
    toast(`Images saved. Insert from the image picker: ${paths.join(', ')}`, 6000);
  }
}

function sendImages(files: File[], from: number, to = from) {
  if (!files.length) return;
  const batch: ImageBatch = {
    from, to, original: editor.state.doc.slice(from, to), valid: true, remaining: files.length,
    paths: Array(files.length).fill(undefined),
  };
  batches.add(batch);
  files.forEach((file, index) => {
    const requestId = ++imgReq;
    uploads.set(requestId, { batch, index });
    const reader = new FileReader();
    reader.onerror = reader.onabort = () => finishImage(requestId);
    reader.onload = () => {
      const url = String(reader.result);
      post({ type: 'saveImage', requestId, name: file.name || 'image', mime: file.type || 'image/png', data: url.slice(url.indexOf(',') + 1) });
    };
    reader.readAsDataURL(file);
  });
}

export function sendImage(file: File) {
  const { from, to } = editor.state.selection;
  sendImages([file], from, to);
}

const imageFiles = (dt: DataTransfer | null) => Array.from(dt?.files ?? []).filter((f) => f.type.startsWith('image/'));

export const handlePaste = (_v: EditorView, e: ClipboardEvent) => {
  const files = imageFiles(e.clipboardData);
  const { from, to } = editor.state.selection;
  sendImages(files, from, to);
  return files.length > 0;
};

export const handleDrop = (view: EditorView, e: DragEvent) => {
  const files = imageFiles(e.dataTransfer);
  const anchor = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
  sendImages(files, anchor ?? view.state.selection.from);
  return files.length > 0;
};

// Word-view scrolling follows the top visible block. Explicit view switches can reveal the same block in either direction.
let scrollTimer: ReturnType<typeof setTimeout> | undefined;
let lastSourceReveal: number | undefined;

function reportScroll() {
  scrollTimer = undefined;
  // Coalesce source-line lookup while the user is still editing.
  if (!blockLines && timer !== undefined) {
    scrollTimer = setTimeout(reportScroll, 120);
    return;
  }
  if (window.scrollY === lastSourceReveal) return;
  lastSourceReveal = undefined;
  const line = visibleSourceLine();
  if (line !== undefined) post({ type: 'scroll', line });
}

function indexLines({ text, starts }: ReturnType<typeof composeBody>): number[] {
  let line = frontmatter.match(/\n/g)?.length ?? 0;
  let at = 0;
  return starts.map((start) => {
    for (; at < start; at++) if (text.charCodeAt(at) === 10) line++;
    return line;
  });
}

// Scroll reports share the exact save projection. Warm it after paint, with bounded
// idle slices; a source jump or edit can finish the same map synchronously.
function prepareScrollIndex(map: SourceMap) {
  if (typeof requestIdleCallback !== 'function') return;
  const prepare = (deadline: IdleDeadline) => {
    if (editor.isDestroyed || source !== map || editor.state.doc !== map.doc || blockLines) return;
    const until = performance.now() + 4;
    if (deadline.timeRemaining() > 4 && prepareSourceMap(map, () => performance.now() < until)) {
      blockLines = indexLines(composeBody(map.doc, map));
    } else requestIdleCallback(prepare);
  };
  requestIdleCallback(prepare);
}

function sourceLines(): number[] {
  return blockLines ??= indexLines(composeBody(editor.state.doc, source));
}

function visibleSourceLine(): number | undefined {
  const blocks = editor.view.dom.children;
  const idx = visibleBlockIndex(blocks);
  if (idx === blocks.length) return undefined;
  const lines = sourceLines();
  return lines[Math.min(idx, lines.length - 1)] ?? 0;
}

export function revealSourceLine(line: number) {
  const blocks = editor.view.dom.children;
  const lines = sourceLines();
  let low = 0, high = lines.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (lines[mid] <= line) low = mid + 1;
    else high = mid;
  }
  const i = low - 1;
  if (i < 0) window.scrollTo({ top: 0, behavior: 'instant' });
  else if (i !== visibleBlockIndex(blocks)) blocks[i]?.scrollIntoView({ block: 'start', behavior: 'instant' });
  lastSourceReveal = window.scrollY;
}

// A saved offset can lie far below the provisional height of a tall diagram.
// Use the reader's own fingerprint relocation, including after an external edit,
// and give its target enough space before the reader performs the final scroll.
export function reserveReadingOffset(view: EditorView, position: unknown) {
  if (!isReadingPosition(position) || position.offset <= 0) return;
  const selector = '.md-preview-msg[data-pending]';
  const provisional = view.dom.querySelector<HTMLElement>(`:scope > .md-preview-block > ${selector}`);
  if (!provisional || position.offset < provisional.clientHeight) return;
  const target = revealReadingPosition(view, position);
  const message = target?.querySelector<HTMLElement>(`:scope > ${selector}`);
  if (message) message.style.minBlockSize = `max(${message.style.minBlockSize || '0px'}, ${position.offset + 1}px)`;
}

/** Wire the editor to the host and announce `ready` (the host answers with `resources` + the first `update`). */
export function startSync(ed: Editor, page: HTMLElement, props: (frontmatter: string) => void, commitProperties: () => void, reader?: Reader, wishlist?: ReturnType<typeof import('./wishlist').mountWishlist>) {
  window.addEventListener('md-flush', flush); // a diagram tab is about to open: send pending edits first
  // a block's Source: the whole document's markdown beside the Word view, at the top-level block holding `pos`
  window.addEventListener('md-source-at', (e) => {
    const pos = (e as CustomEvent<number>).detail;
    flush();
    let index = 0;
    editor.state.doc.forEach((node, offset, i) => { if (offset <= pos && pos < offset + node.nodeSize) index = i; });
    const lines = sourceLines();
    post({ type: 'showSource', line: lines[Math.min(index, lines.length - 1)] ?? 0 });
  });
  // a code block's Copy button (markdown/decorations.ts) → host clipboard
  window.addEventListener('md-copy', (e) => post({ type: 'copyText', text: String((e as CustomEvent).detail ?? '') }));
  editor = ed;
  showProps = props;
  const flashExternal = mountExternalFlash(ed);
  editor.on('transaction', ({ transaction }) => {
    if (!transaction.docChanged) return;
    for (const batch of batches) {
      if (!batch.valid) continue;
      const from = transaction.mapping.mapResult(batch.from, 1);
      const to = transaction.mapping.mapResult(batch.to, batch.from === batch.to ? 1 : -1);
      batch.valid = !from.deleted && !to.deleted && from.pos <= to.pos;
      batch.from = from.pos;
      batch.to = to.pos;
    }
  });

  // The host opens links so the webview cannot navigate or launch an app on its own.
  page.addEventListener('click', (e) => {
    const href = (e.target as Element).closest('a')?.getAttribute('href');
    if (href == null || e.defaultPrevented) return;
    e.preventDefault();
    if (href && e.button === 0 && !e.shiftKey && !e.altKey && (e.metaKey || e.ctrlKey || editor.state.selection.empty)) {
      flush();
      post({ type: 'openLink', href });
    }
  });

  // VS Code's webview shell forwards every keydown that reaches `window` to the workbench keybindings. A key the editor
  // already handled (preventDefault) must stop here, or ⌘K starts a VS Code chord and ⌘⌥←/→ switches tabs.
  // That includes ⌘Z/⇧⌘Z: when the editor's history undid something, VS Code must not undo the TextDocument as well
  // (that was a double undo). With nothing left to undo here the key is not handled and VS Code's own undo runs.
  page.addEventListener('keydown', (e) => { if (e.defaultPrevented) e.stopPropagation(); });

  document.addEventListener('keydown', (e) => {
    const changeDirection = matchesShortcut(e, 'nextChange') ? 1 : matchesShortcut(e, 'previousChange') ? -1 : 0;
    if (changeDirection && navigateChanges(changeDirection)) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    const source = matchesShortcut(e, 'showSource');
    if (!source && !matchesShortcut(e, 'save')) return;
    e.preventDefault();
    e.stopPropagation();
    commitProperties();
    if (source) showSourceBeside();
    else {
      flush();
      post({ type: 'saveDocument' });
    }
  });
  if (document.getElementById('editor')?.dataset.mode === 'drive') {
    window.addEventListener('md-drive-flush', () => { commitProperties(); flush(); });
  }
  window.addEventListener('blur', () => { commitProperties(); if (timer !== undefined) flush(); });
  window.addEventListener('pagehide', () => { if (timer !== undefined) flush(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && timer !== undefined) flush();
  });

  window.addEventListener('scroll', () => { scrollTimer ??= setTimeout(reportScroll, 120); }, { passive: true });

  let mergeVersion = 0;
  const showDiskChange = diskChangeBanner(page, (action, notice) => {
    if (action === 'merge' || action === 'compare') {
      commitProperties();
      flush();
    }
    post({ type: 'respondToDiskChange', action, notice, baseVersion });
  });
  const showConflicts = conflictCard(line => {
    const starts = sourceLines();
    const next = starts.findIndex(start => start > line);
    return editor.view.dom.children[Math.max(0, (next < 0 ? starts.length : next) - 1)] as HTMLElement ?? page;
  }, (id, choice) => {
    commitProperties();
    flush();
    post({ type: 'resolveMerge', version: mergeVersion, id, choice });
  });
  onHostMessage((m) => {
    if (m.type === 'diskChange') showDiskChange(m);
    else if (m.type === 'diskMerge') {
      if (m.version < baseVersion) return;
      mergeVersion = m.version;
      showConflicts(m.cards);
      if (m.merged) toast('Merged changes from disk');
    } else if (m.type === 'update') {
      // The host only posts changes this view did not cause (or a resync after rejecting a stale edit).
      if (m.version < baseVersion) return;
      const before = m.external === true && m.version > baseVersion && lastSent !== undefined && lastSent !== m.markdown
        ? { doc: editor.state.doc, frontmatter } : undefined;
      baseVersion = m.version;
      const pending = timer !== undefined || acknowledged < revision;
      if (lastSent === undefined && pendingCheckpoint !== undefined) {
        if (pendingCheckpoint === m.markdown) recordCheckpoint();
        else recover(pendingCheckpoint);
      }
      if (pending && lastSent !== undefined) {
        const draft = currentMarkdown();
        if (draft !== m.markdown) recover(draft);
        else recordCheckpoint();
      }
      clearTimeout(timer);
      timer = undefined;
      acknowledged = revision;
      if (!pending && m.markdown === lastSent) return;
      const opening = lastSent === undefined;
      lastSent = m.markdown;
      const apply = () => applyMarkdown(m.markdown);
      const update = m.diskMerge ? () => preserveMergeSelection(editor, apply) : apply;
      if (reader) reader.preservePosition(update);
      else update();
      if (reader && opening) reserveReadingOffset(editor.view, m.readingPosition);
      reader?.load(m.readingPosition);
      if (before && source) flashExternal(before, { source, frontmatter });
    } else if (m.type === 'revealSourceLine') {
      reader?.cancelRestore();
      if (!m.exact || !revealExactLine(editor, currentMarkdown(), sourceProjection(), m.line)) revealSourceLine(m.line);
      lastSourceReveal = window.scrollY;
    } else if (m.type === 'editAccepted') {
      acknowledged = Math.max(acknowledged, m.revision);
      if (acknowledged === revision && timer === undefined && pendingCheckpoint === lastSent) recordCheckpoint();
    } else if (m.type === 'draftStored') {
      if (recovery?.requestId !== m.requestId) return;
      if (pendingCheckpoint === recovery.markdown) recordCheckpoint();
      recovery = undefined;
    } else if (m.type === 'resources') {
      setImageBase(m.baseUri);
      if (lastSent !== undefined) applyMarkdown(currentMarkdown()); // re-render images with the new base
    } else if (m.type === 'imageSaved') {
      finishImage(m.requestId, m.path);
    } else if (m.type === 'settings') {
      applySettings(m.settings, reader);
    } else if (m.type === 'paneLayout') {
      applyPaneLayout(m.fitAvailableWidth);
    } else if (m.type === 'wishlist' || m.type === 'openWishlist') {
      wishlist?.(m);
    } else if (m.type === 'docPath') {
      showDocPath(m);
    } else if (m.type === 'pageAction') {
      if (m.action === 'toggleReadingMode') reader?.toggleMode();
      else if (m.action === 'backToReadingPosition') reader?.backToPosition();
      else runPageAction(editor, m.action);
    }
  });

  post({ type: 'ready' });
}
