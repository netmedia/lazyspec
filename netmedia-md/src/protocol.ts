// CONTRACT between extension host and webview. Both sides import only from here.
// The VS Code TextDocument is the single source of truth; the webview never holds state the host can't rebuild.

import type { ImageAction, WishlistSnapshot } from './protocol/webview.ts';
export { WISH_STATUSES, WISH_TITLE_LIMIT } from './protocol/webview.ts';
export type { ImageAction, WebviewMessage, WishStatus, WishSummary, WishlistAction, WishlistSnapshot } from './protocol/webview.ts';

export type ReviewAction = 'accept' | 'reject';
/** Half-open UTF-16 offsets in the LF-normalized base and current TextDocument. */
export interface ReviewRange { baseFrom: number; baseTo: number; from: number; to: number }
export interface ChangesReview {
  type: 'changesReview';
  action: ReviewAction;
  baseId: number;
  sourceHash: number;
  ranges: ReviewRange[] | 'all';
}

export type MergeChoice = 'mine' | 'external' | 'both';
export interface MergeCard { id: number; line: number; mine: string; external: string }
export interface ResolveMerge { type: 'resolveMerge'; version: number; id: number; choice: MergeChoice }
export type DiskChangeAction = 'merge' | 'compare' | 'keepMine' | 'close';
export interface RespondToDiskChange {
  type: 'respondToDiskChange';
  action: DiskChangeAction;
  notice: number;
  baseVersion: number;
}

export function isDiskChangeResponse(input: unknown): input is RespondToDiskChange {
  if (!input || typeof input !== 'object') return false;
  const m = input as Partial<RespondToDiskChange>;
  return m.type === 'respondToDiskChange' && Number.isSafeInteger(m.notice) && Number.isSafeInteger(m.baseVersion) &&
    (m.action === 'merge' || m.action === 'compare' || m.action === 'keepMine' || m.action === 'close');
}

export function isResolveMerge(input: unknown): input is ResolveMerge {
  if (!input || typeof input !== 'object') return false;
  const m = input as Partial<ResolveMerge>;
  return m.type === 'resolveMerge' && Number.isSafeInteger(m.version) && Number.isSafeInteger(m.id) &&
    (m.choice === 'mine' || m.choice === 'external' || m.choice === 'both');
}

/** Host → webview */
export type HostMessage =
  | { type: 'annotationReattachRequest'; requestId: number; id: string }
  | { type: 'annotationEdit'; action: 'edit' | 'setType' | 'reattach'; id?: string }
  | { type: 'annotationShowResolved'; show: boolean }
  | { type: 'bookmarksState'; revision: number; anchors: BookmarkAnchor[]; sourceHash?: number }
  | { type: 'suggestionDiscarded'; id: string }
  | { type: 'bookmarkCommand'; action: BookmarkCommand }
  | { type: 'bookmarkJump'; id: string }
  | { type: 'bookmarkDocumentVersion'; version: number }
  | { type: 'diskChange'; notice: number; count: number }
  | { type: 'diskMerge'; version: number; cards: MergeCard[]; merged?: boolean }
  | { type: 'changesReviewAll'; action: ReviewAction }
  | { type: 'compareDocument'; original: string; modified: string; originalBase: string; modifiedBase: string; syncScroll: boolean; autoJump: boolean; canOpenDocument: boolean; gitOnly?: boolean; originalLabel?: string; modifiedLabel?: string; authors?: { added: LineAuthor[]; removed: LineAuthor[] } }
  | { type: 'compareError'; message: string }
  /** `head` is the HEAD file text, sent only for the branch source. */
  | { type: 'changesBase'; source: ChangesSource; label: string; text: string | null; head?: string | null; unavailable?: ChangesBaseUnavailable; error?: string; baseId?: number; blocked?: string; authors?: { added: LineAuthor[]; removed: LineAuthor[] }; sources: ChangesSourceOption[] }
  /** Source snapshot is needed when the visual projection normalizes the original Markdown. */
  | { type: 'blame'; source: string; lines: LineAuthor[] }
  | { type: 'changesState'; enabled: boolean }
  | { type: 'changesNavigate'; dir: 1 | -1 }
  | { type: 'copyClaudeReference' }
  | { type: 'sendSelectionToAi' }
  | { type: 'aiChatSetting'; destination: AiChat }
  | { type: 'aiChatResult'; message: string }
  /** Test-only host hook for exercising real Word View selections. */
  | { type: 'testSelectText'; from: number; to: number; viaShortcut?: boolean }
  /** Full document text. Sent on load and whenever the document changes from outside the webview. */
  | { type: 'update'; markdown: string; version: number; external?: true; diskMerge?: true; readingPosition?: ReadingPosition }
  | { type: 'editAccepted'; revision: number }
  | { type: 'prepareTextSwitch' }
  | { type: 'textSwitchCancelled' }
  | { type: 'draftStored'; requestId: number }
  /** 0-based. `exact`: centre and flash that line's own block; otherwise align the top-level block with the top. */
  | { type: 'revealSourceLine'; line: number; exact?: true }
  /** Reply to saveImage, including failures so pending insertions can be released. */
  | { type: 'imageSaved'; requestId: number; path?: string }
  /** Map from relative image src → webview-loadable URI (asWebviewUri). Sent with/after `update`. */
  | { type: 'resources'; baseUri: string }
  /** Reply to `imageAction`. `src` = new relative path (replace/rename), or `cancelled` when the user backed out. */
  | { type: 'imageResult'; requestId: number; action: ImageAction; src?: string; cancelled?: boolean }
  /** Reply to `listImages`: image files under the document's folder (recursively), nearest first. */
  | { type: 'images'; requestId: number; images: ImageRef[] }
  /** Reply to `listPages`: markdown files in the workspace (max 500), sorted by `detail`. */
  | { type: 'pages'; requestId: number; pages: PageRef[] }
  /** Reading preferences from the `mdEditor.*` settings. Sent on `ready` (before the first `update`) and on every change. */
  | { type: 'settings'; settings: ViewSettings }
  | { type: 'paneLayout'; fitAvailableWidth: boolean }
  | { type: 'wishlist'; enabled: boolean; snapshot?: WishlistSnapshot }
  | { type: 'openWishlist' }
  /** Reply to `getLinkInfo`: what a link points at (for the hover card). */
  | { type: 'linkInfo'; requestId: number; info: LinkInfo }
  /** Reply to `checkLinks`: the hrefs whose local target does not exist (web links are never checked). */
  | { type: 'linksChecked'; requestId: number; missing: string[] }
  /** Reply to `listBacklinks`: other markdown files that link to this document. */
  | { type: 'backlinks'; requestId: number; links: Backlink[] }
  /** Reply to `listTemplates`: markdown files in `.templates/` folders (nearest first). */
  | { type: 'templates'; requestId: number; templates: TemplateRef[] }
  /** Reply to `readTemplate`: the template's markdown, or null if it is not a listed template. */
  | { type: 'template'; requestId: number; markdown: string | null }
  /** A VS Code command (palette / keybinding) asking the focused Word view for a page action. */
  | { type: 'pageAction'; action: PageAction }
  /** The document's path for the in-page path line: breadcrumb `segments` (empty for an untitled file) and whether the click can copy a path. */
  | { type: 'docPath'; segments: string[]; copyable: boolean }
  /** Reply to `copyPath`: the path was copied (`ok`) or why not; `message` is the toast text. */
  | { type: 'pathCopied'; requestId: number; ok: boolean; message: string }
  /** Reply to `listLinkTargets`: project files for the link box, markdown pages first, then images, then other files. */
  | { type: 'linkTargets'; requestId: number; targets: LinkTarget[] }
  /** Croatian proofreading is on and the croat binary exists (sent with `settings` and whenever either changes). Shows the bubble
   *  entry. `live`: also proofread while typing (`mdEditor.croat.live`, only meaningful when `available`). */
  | { type: 'croatStatus'; available: boolean; live: boolean }
  /** The VS Code commands "Proofread Croatian Selection / Page": a full report of the selection (or the block at the caret) or the page. */
  | { type: 'croatRun'; scope: 'selection' | 'page' }
  /** The VS Code command "Next Croatian Suggestion": open the next live finding after the caret. */
  | { type: 'croatNext' }
  /** Reply to `croat`: the validated result, or an `error` (shown as a toast), or `cancelled`. */
  | { type: 'croatResult'; requestId: number; result?: CroatResult; error?: string; cancelled?: boolean }
  /** Reply to `croatLive`: one validated result per answered item (by `id`), or an `error`, or `cancelled`. */
  | { type: 'croatLiveResult'; requestId: number; results?: CroatLiveResult[]; error?: string; cancelled?: boolean };
export type AiChat = 'claude-code' | 'copilot' | 'clipboard';
export type ChangesSource = 'save' | 'staged' | 'head' | 'commit' | 'branch';
/** Display state when there is no usable baseline, distinct from an empty baseline. */
export interface ChangesBaseUnavailable { label: string; detail: string }
export interface LineAuthor {
  /** 1-based line in the text described by this author. */
  line: number;
  commit: string | null;
  author: string;
  /** ISO date. */
  date: string;
  summary: string;
}
export interface ChangesSourceOption {
  source: ChangesSource;
  label: string;
  detail: string;
  commit?: string;
  target?: string;
  pr?: { number: number; title: string; head: string; base: string };
}
/** One block for live proofreading: `id` is the webview's hash of `text` (unique within a request). */
export interface CroatLiveItem {
  id: string;
  text: string;
}
export interface CroatLiveResult {
  id: string;
  result: CroatResult;
}
/** One correction from croat. `start`/`end` are UTF-16 offsets into the text that was sent; `original` is that slice. */
export interface CroatEdit {
  start: number;
  end: number;
  original: string;
  replacement: string;
  kind: string;
  /** croat's stable id of this finding (the same for the same finding in the same text); used to ignore it. */
  id?: string;
}
/** A non-standard form croat found (Serbian, Bosnian, Montenegrin, ekavian, Cyrillic). Informational: only `edits` change text. */
export interface CroatVariant {
  word: string;
  kind: string;
  suggestion?: string;
  /** UTF-16 offsets of `word` in the text that was sent, when croat reports them (validated by the host). */
  start?: number;
  end?: number;
}
/** What croat answered, validated by the host (edits sorted, non-overlapping, inside the text, `original` matching). */
export interface CroatResult {
  edits: CroatEdit[];
  variants: CroatVariant[];
}
/** A file the link box can point at. */
export interface LinkTarget extends PageRef {
  kind: 'page' | 'image' | 'file';
}
export type OfficeExport = 'docx' | 'googleDocs' | 'googleMarkdown';
export type PageAction = 'copyPath' | 'copyRich' | 'copyMarkdown' | 'exportPdf' | 'find' | 'toggleReadingMode' | 'backToReadingPosition' | OfficeExport;

/** A rendered block, with a fingerprint for relocations and an offset within the viewport. */
export interface ReadingPosition { block: number; fingerprint: number; offset: number }

export const MAX_BOOKMARKS = 200;
export const ANNOTATION_TYPES = ['bookmark', 'comment', 'todo', 'bug', 'question', 'draft', 'check', 'note', 'suggestion'] as const;
export type AnnotationType = typeof ANNOTATION_TYPES[number];
export function annotationCanResolve(type: unknown): boolean {
  return type === 'comment' || type === 'todo' || type === 'bug' || type === 'question';
}
export interface AnnotationQuote { type: 'TextQuoteSelector'; exact: string; prefix: string; suffix: string }
export interface AnnotationPosition { type: 'TextPositionSelector'; start: number; end: number }
export interface AnnotationElement { kind: 'image' | 'diagram' | 'table' | 'cell' | 'code' | 'callout'; block: number; key: string }
export const MAX_SUGGESTION_TEXT = 65_536;
export interface SuggestionSpan { from: number; to: number }
export interface Suggestion {
  original: string; proposed: string; selector: AnnotationQuote; position?: SuggestionSpan;
  author?: string; current?: SuggestionSpan; stale?: boolean;
}
export interface AnnotationReply { author: string; date: string; text: string }
export interface BookmarkAnchor {
  /** Missing only on legacy anchors. Persisted annotations always have a type. */
  type?: AnnotationType;
  name?: string;
  section?: string;
  note?: string;
  status?: 'open' | 'resolved' | 'applied' | 'discarded';
  suggestion?: Suggestion;
  replies?: AnnotationReply[];
  quote?: AnnotationQuote;
  endQuote?: AnnotationQuote;
  lineHint?: number; // Original one-based source line from an imported mark.
  position?: AnnotationPosition;
  element?: AnnotationElement;
  targetNode?: 'paragraph' | 'heading' | 'listItem' | 'taskItem';
  detached?: boolean;
  unanchored?: boolean;
  id: string;
  index: number;
  offset: number;
  fingerprint: { block: number; before: number | null; after: number | null };
  preview: string;
}
export type BookmarkCommand = 'toggle' | 'next' | 'previous' | 'list' | 'add' | 'comment' | 'rename' | 'setType' | 'suggest' | 'applySuggestions' | 'copyWithNotes';
export interface BookmarkItem {
  name?: string;
  id: string;
  index: number;
  offset: number;
  path: string;
  preview: string;
}
export type BookmarkMessage =
  | { type: 'annotationReattachTarget'; requestId: number; anchor: BookmarkAnchor; sourceHash: number }
  | { type: 'suggestionSave'; id: string; revision: number; proposed: string; reason?: string; target?: SuggestionSpan & { original: string; sourceHash: number } }
  | { type: 'suggestionAction'; action: 'preview' | 'apply' | 'discard' | 'undo'; id: string; revision: number; sourceHash?: number }
  | { type: 'suggestionApplyAll'; sourceHash: number }
  | { type: 'annotationPut'; anchor: BookmarkAnchor; revision: number }
  | { type: 'annotationReply'; id: string; text: string }
  | { type: 'bookmarkPut'; anchor: BookmarkAnchor }
  | { type: 'bookmarkRemove'; id: string }
  | { type: 'bookmarkRelocate'; revision: number; documentVersion: number; anchors: BookmarkAnchor[] }
  | { type: 'bookmarkItems'; items: BookmarkItem[] };

export function isBookmarkAnchor(input: unknown): input is BookmarkAnchor {
  if (!input || typeof input !== 'object') return false;
  const { id, index, offset, preview, fingerprint } = input as Partial<BookmarkAnchor>;
  const uint = (value: unknown, max: number) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= max;
  const neighbour = (value: unknown) => value === null || uint(value, 0xffffffff);
  const a = input as Partial<BookmarkAnchor>;
  const short = (v: unknown, n: number) => typeof v === 'string' && v.length <= n;
  const quote = (q?: AnnotationQuote) => q === undefined || (q?.type === 'TextQuoteSelector' &&
    short(q.exact, 160) && !!q.exact && short(q.prefix, 64) && short(q.suffix, 64) &&
    [...q.prefix].length <= 32 && [...q.suffix].length <= 32);
  const span = (r?: SuggestionSpan) => r === undefined || (r && uint(r.from, Number.MAX_SAFE_INTEGER) &&
    uint(r.to, Number.MAX_SAFE_INTEGER) && r.from <= r.to);
  const s = a.suggestion;
  const suggestion = a.type === 'suggestion' ? s && short(s.original, MAX_SUGGESTION_TEXT) && !!s.original &&
    short(s.proposed, MAX_SUGGESTION_TEXT) && s.selector?.type === 'TextQuoteSelector' &&
    s.selector.exact === s.original && short(s.selector.prefix, 64) && short(s.selector.suffix, 64) &&
    span(s.position) && span(s.current) && (s.author === undefined || short(s.author, 512)) &&
    (s.stale === undefined || typeof s.stale === 'boolean') && a.status !== 'resolved' : s === undefined &&
    a.status !== 'applied' && a.status !== 'discarded';
  return !!suggestion && (a.type === undefined || ANNOTATION_TYPES.includes(a.type)) && (a.name === undefined || short(a.name, 60)) &&
    (a.targetNode === undefined || ['paragraph', 'heading', 'listItem', 'taskItem'].includes(a.targetNode)) &&
    (a.section === undefined || short(a.section, 480)) && (a.note === undefined || short(a.note, 16384)) &&
    (a.status === undefined || ['open', 'resolved', 'applied', 'discarded'].includes(a.status)) && quote(a.quote) && quote(a.endQuote) &&
    (a.replies === undefined || (Array.isArray(a.replies) && a.replies.length <= 256 && a.replies.every(r =>
      r && short(r.author, 512) && short(r.date, 64) && short(r.text, 16384)))) &&
    (a.lineHint === undefined || a.lineHint > 0 && uint(a.lineHint, Number.MAX_SAFE_INTEGER)) &&
    (a.detached === undefined || typeof a.detached === 'boolean') && (a.unanchored === undefined || typeof a.unanchored === 'boolean') &&
    (a.position === undefined || (a.position?.type === 'TextPositionSelector' && uint(a.position.start, MAX_BYTES) &&
      uint(a.position.end, MAX_BYTES) && a.position.end >= a.position.start)) &&
    (a.element === undefined || (a.element && ['image','diagram','table','cell','code','callout'].includes(a.element.kind) &&
      uint(a.element.block, MAX_BYTES) && short(a.element.key, 4096))) && typeof id === 'string' && /^[a-z0-9-]{1,64}$/.test(id) &&
    uint(index, MAX_BYTES) && uint(offset, MAX_BYTES) && typeof preview === 'string' && preview.length <= 160 &&
    !!fingerprint && typeof fingerprint === 'object' && uint(fingerprint.block, 0xffffffff) &&
    neighbour(fingerprint.before) && neighbour(fingerprint.after);
}
export type ExportWarnings = { omittedImages?: number; diagramsAsSource?: number; reducedGraphics?: number };
/** What a link points at. `kind` decides the card: page/file (local), web (http/https), anchor (#slug), mail. */
export interface LinkInfo {
  kind: 'page' | 'file' | 'web' | 'anchor' | 'mail';
  href: string;
  /** Local targets: the file exists. Web/mail: always true (never fetched). Anchor: always true (the webview checks headings). */
  exists: boolean;
  /** Page: its first heading or file name. Web: the host name. */
  title?: string;
  /** Workspace-relative path (local) or the full URL (web). */
  detail?: string;
  /** Page: the first paragraph of text, ≤ 160 chars. */
  snippet?: string;
  /** Missing local target: closest markdown files by name (≤ 3). */
  suggestions?: PageRef[];
}
/** A markdown file that links to the current document. */
export interface Backlink {
  title: string;
  /** Workspace-relative path for display. */
  detail: string;
  /** Relative to the current document (ready for openLink). */
  href: string;
  /** The text around the link, ≤ 160 chars. */
  snippet: string;
}
/** A markdown template from a `.templates/` folder. */
export interface TemplateRef {
  title: string;
  /** Workspace-relative path for display. */
  detail: string;
  /** Opaque id for `readTemplate` (the host re-validates it). */
  path: string;
  /** Frontmatter `description:` or the first line of text. */
  description: string;
}
/** Bundled reading fonts plus two free ones (the OS UI font, the editor's monospace font). */
export type ReadingFont = 'atkinson' | 'lexend' | 'inter' | 'andika' | 'system' | 'editor';
export const PAGE_WIDTH_PRESETS = ['narrow', 'normal', 'wide', 'full'] as const;
type PageWidthPreset = typeof PAGE_WIDTH_PRESETS[number];
export const DIAGRAM_STYLES = ['report', 'blueprint'] as const;
export type DiagramStyle = typeof DIAGRAM_STYLES[number];
/** Personal view preferences. Display only: none of them ever changes the saved markdown. */
export interface ViewSettings {
  font: ReadingFont;
  codeFont: 'editor' | 'atkinsonMono';
  /** Body text px; 0 = follow `editor.fontSize` (× 1.2, never below 17). */
  textSize: number;
  lineSpacing: 'compact' | 'comfortable' | 'relaxed';
  pageWidth: PageWidthPreset;
  readingMode: boolean;
  paragraphFocus: boolean;
  diagramWidth: 'expanded' | 'text';
  /** Inline Mermaid diagrams: today's fitted picture, or the map-like Next viewer (drag pans, scroll moves the page, minimap). */
  diagramViewer: 'classic' | 'next';
  diagramStyle: DiagramStyle;
  /** Links with `animation:` in the source flow on screen ('authored') or are drawn still ('off'). Print is always still. */
  diagramMotion: 'authored' | 'off';
  /** Edit diagram opens the diagram in its own editor tab ('tab', Super Edit) or the editor inside the block ('inline'). */
  diagramEditor: 'tab' | 'inline';
  /** Menus and Properties px; the Outline uses the smaller UI size. 0 follows VS Code's UI font size. */
  uiSize: number;
  outline: 'auto' | 'button' | 'off';
  /** VS Code-style document minimap at the right edge. */
  minimap: boolean;
  extraSpacing: boolean;
  spellcheck: boolean;
  colors: 'github' | 'theme';
  /** Syntax colours: GitHub (default), Modus (WCAG AAA, ≥ 7:1) or VS Code Dark+/Light+. */
  codeColors: 'github' | 'modus' | 'vscode';
  codeLineNumbers: boolean;
  codeWrap: boolean;
  /** Seconds the pointer must rest before showing blame. */
  blameHoverDelay: number;
}
export const DEFAULT_SETTINGS: ViewSettings = {
  font: 'atkinson', codeFont: 'editor', textSize: 0, lineSpacing: 'comfortable', pageWidth: 'normal',
  readingMode: false, paragraphFocus: true,
  diagramWidth: 'expanded', diagramViewer: 'classic', diagramStyle: 'report', diagramMotion: 'authored', diagramEditor: 'tab', uiSize: 0, outline: 'auto', minimap: true, extraSpacing: false, spellcheck: true, colors: 'theme',
  codeColors: 'github', codeLineNumbers: false, codeWrap: false, blameHoverDelay: 4,
};
/** A pickable image file. `href` is relative to the current document (POSIX, URI-encoded, ready for `![](href)`). */
export interface ImageRef {
  /** File name, e.g. "logo.png". */
  title: string;
  /** Path relative to the document's folder, e.g. "assets/logo.png". */
  detail: string;
  href: string;
  /** Webview-loadable URI (asWebviewUri) for the thumbnail. */
  preview: string;
  /** File size in bytes. */
  size: number;
}
/** A linkable markdown file. `href` is relative to the current document, POSIX, URI-encoded (ready for `[t](href)`). */
export interface PageRef {
  /** File name without extension, e.g. "roadmap". */
  title: string;
  /** Workspace-relative path for display, e.g. "plans/roadmap.md". */
  detail: string;
  href: string;
  /** Short status labels shown beside the row in link pickers, e.g. ["Restricted", "Unpublished"]. */
  badges?: string[];
}

export const VIEW_TYPE = 'mdEditor.word';
export const DEBOUNCE_MS = 250;
export const MAX_BYTES = 1024 * 1024;
/** Largest text sent to croat in one request (UTF-8 bytes). */
export const CROAT_MAX_BYTES = 32 * 1024;
/** Limits of one live batch (croat's `croat/checkBatch` accepts ≤ 500 items and ≤ 512 KB). */
export const CROAT_BATCH_MAX_ITEMS = 500;
export const CROAT_BATCH_MAX_BYTES = 512 * 1024;
