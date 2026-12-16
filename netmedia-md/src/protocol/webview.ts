// Messages the webview sends to the extension host.
import type { BookmarkMessage, ChangesReview, ChangesSource, CroatLiveItem, ExportWarnings, OfficeExport,
  ReadingPosition, ResolveMerge, RespondToDiskChange, ViewSettings } from '../protocol';

/** Webview → host */
export const WISH_STATUSES = ['open', 'approved', 'completed', 'rejected', 'discarded'] as const;
export const WISH_TITLE_LIMIT = 200;
export type WishStatus = (typeof WISH_STATUSES)[number];
export interface WishSummary {
  id: string;
  title: string;
  created: string;
  status: WishStatus;
}
export interface WishlistSnapshot {
  items: WishSummary[];
  folderExists: boolean;
  notice?: string;
}

export type WishlistAction =
  | { type: 'listWishes' }
  | { type: 'addWish' }
  | { type: 'openWish'; id: string }
  | { type: 'openWishlistFolder' };

export type WebviewMessage =
  | BookmarkMessage
  | ResolveMerge
  | RespondToDiskChange
  | ChangesReview
  | WishlistAction
  | { type: 'compareScroll'; enabled: boolean }
  | { type: 'changesOpenCommit'; commit: string }
  /** Webview source menu selection, handled by the host through the same path as its QuickPick. */
  | { type: 'changesPickSource'; source: ChangesSource; commit?: string; target?: string; pr?: number }
  | { type: 'changesToggle' }
  | { type: 'changesStatus'; current: number; total: number }
  | { type: 'compareSource' }
  | { type: 'compareOpenDocument' }
  | { type: 'changesSwitchCompare' }
  | { type: 'compareOpenLink'; side: 'original' | 'modified'; href: string }
  /** Webview is ready to receive the first `update`. */
  | { type: 'ready' }
  /** User edited the document. `markdown` is the full serialized text (debounced ~250 ms).
   *  `baseVersion` = version of the last `update` the webview applied. The host rejects the edit (and re-posts
   *  `update`) if the document changed from another source after that version — external changes win. */
  | { type: 'edit'; markdown: string; baseVersion: number; revision?: number }
  | { type: 'recoverDraft'; markdown: string; requestId?: number }
  | { type: 'saveDocument' }
  | { type: 'setPageWidth'; width: ViewSettings['pageWidth'] }
  | { type: 'textSize'; action: 'larger' | 'smaller' | 'reset' }
  | { type: 'setReadingPref'; key: 'lineSpacing' | 'font'; value: string }
  | { type: 'setReadingMode'; enabled: boolean }
  | { type: 'setParagraphFocus'; enabled: boolean }
  /** User clicked a link. `href` is the raw link target as written in markdown. `sameTab`: a plain click on the link in a
   *  follow-mode host (links/card.ts), which may replace the current page; other opens (hover card Open, backlinks) do not. */
  | { type: 'openLink'; href: string; sameTab?: boolean }
  /** User pasted/dropped an image. `data` is base64 without data: prefix. */
  | { type: 'saveImage'; requestId: number; name: string; mime: string; data: string }
  /** Top visible block's 0-based source line, for one-way scroll sync to the source editor. */
  | { type: 'scroll'; line: number }
  | { type: 'readingPosition'; position: ReadingPosition }
  /** User clicked the frontmatter "Properties" strip or pressed the source shortcut inside the webview. */
  | { type: 'showSource'; line?: number }
  | { type: 'switchToText'; line?: number; revision?: number }
  /** Open the `index`-th mermaid block (body `text`) in its own diagram tab (Super Edit). */
  | { type: 'openDiagramTab'; index: number; text: string }
  /** A diagram tab finished editing (Done): close it. */
  | { type: 'closeDiagramTab' }
  /** A code block's Copy button: put `text` on the system clipboard. */
  | { type: 'copyText'; text: string }
  /** Hover card: describe this link target (reply: `linkInfo`). */
  | { type: 'getLinkInfo'; requestId: number; href: string }
  /** Link box (⌘K, hover card Edit, image URL): every project file (reply: `linkTargets`). */
  | { type: 'listLinkTargets'; requestId: number }
  /** Which of these local link targets are missing (reply: `linksChecked`). */
  | { type: 'checkLinks'; requestId: number; hrefs: string[] }
  /** Pages linking here (reply: `backlinks`). */
  | { type: 'listBacklinks'; requestId: number }
  /** `/template` picker (reply: `templates`). */
  | { type: 'listTemplates'; requestId: number }
  /** Template body to insert (reply: `template`). */
  | { type: 'readTemplate'; requestId: number; path: string }
  /** Copy `<workspace-relative path>#slug` for a heading to the clipboard. */
  | { type: 'copyHeadingLink'; slug: string }
  /** Copy this document's workspace-relative path (the host computes it from its own document, never from the webview). */
  | { type: 'copyPath'; requestId: number }
  | { type: 'copyClaudeReference'; requestId: number; from: number; to: number; hash: number }
  | { type: 'sendSelectionToAi'; from: number; to: number; hash: number }
  /** Export: a standalone, styled HTML page; the host saves it and opens it in the browser to print as PDF. */
  | { type: 'exportPdf'; html: string; title: string; warnings?: ExportWarnings }
  | { type: 'savePageExport'; kind: OfficeExport; nodes?: import('../shared/wordExport').WordNode[]; warnings?: ExportWarnings }
  /** "Link to page" in the / menu: ask for the workspace's markdown files (reply: `pages`). */
  | { type: 'listPages'; requestId: number }
  /** "Insert existing image" picker: images in the document's folder and its subfolders (reply: `images`). */
  | { type: 'listImages'; requestId: number }
  /** Image management on an image's `src` as written in markdown (reply: `imageResult`). */
  | { type: 'imageAction'; requestId: number; action: ImageAction; src: string }
  /** Proofread this plain text with croat (reply: `croatResult`). The text goes to croat on stdin only. At most `CROAT_MAX_BYTES` UTF-8 bytes. */
  | { type: 'croat'; requestId: number; text: string }
  /** The user cancelled (or closed) the proofreading request; the host stops waiting for it. */
  | { type: 'croatCancel'; requestId: number }
  /** Live proofreading (while typing): these blocks' plain text, checked in one croat batch (reply: `croatLiveResult`). At most
   *  `CROAT_BATCH_MAX_ITEMS` items and `CROAT_BATCH_MAX_BYTES` UTF-8 bytes; cancelled with `croatCancel`. Never cancels `croat`. */
  | { type: 'croatLive'; requestId: number; items: CroatLiveItem[] };

/**
 * open      — open the file in VS Code's image viewer
 * reveal    — reveal it in the Explorer / OS file manager
 * copyPath  — copy the workspace-relative path
 * replace   — pick another image (native dialog), copy it into the assets folder → new `src`
 * rename    — rename the file on disk (input box) → new `src`; the webview updates every node using the old src
 * deleteFile— move the file to the trash when no markdown file in the workspace still references it (asks first)
 */
export type ImageAction = 'open' | 'reveal' | 'copyPath' | 'replace' | 'rename' | 'deleteFile';
