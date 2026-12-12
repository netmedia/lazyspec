// Runtime validation at the webview-to-host boundary. Expensive formats validate their own nested payloads.
import { Buffer } from 'node:buffer';
import { MAX_BYTES, PAGE_WIDTH_PRESETS, type WebviewMessage } from '../protocol';
import { isReadingPosition } from '../shared/readingPosition';
import { MAX_LINK_LENGTH } from '../shared/linkDestination';

const simple = new Set(['ready', 'goToGhostSelection', 'saveDocument', 'closeDiagramTab', 'compareSource', 'compareOpenDocument', 'changesSwitchCompare', 'listWishes', 'addWish', 'openWishlistFolder']);
const requested = new Set(['listPages', 'listImages', 'listLinkTargets', 'listBacklinks', 'listTemplates', 'copyPath']);
const imageActions = new Set(['open', 'reveal', 'copyPath', 'replace', 'rename', 'deleteFile']);
export const MAX_EDIT_BYTES = 4 * MAX_BYTES;

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const commit = (v: unknown) => str(v, 64) && /^[0-9a-f]{4,64}$/.test(v);
const integer = (v: unknown): boolean => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const markdown = (v: unknown) => str(v, MAX_EDIT_BYTES) && Buffer.byteLength(v) <= MAX_EDIT_BYTES;
const warning = (v: unknown) => v === undefined || integer(v) && Number(v) <= 40000;
function warnings(v: unknown) {
  if (v === undefined) return true;
  if (!v || typeof v !== 'object') return false;
  const w = v as Record<string, unknown>;
  return warning(w.diagramsAsSource) && warning(w.reducedGraphics) && warning(w.omittedImages);
}
/** Reading preferences the in-page menu may write; values must match the settings enums. */
export const READING_PREFS = { lineSpacing: ['compact', 'comfortable', 'relaxed'], font: ['atkinson', 'lexend', 'inter', 'andika', 'system', 'editor'] } as const;
const readingPref = (key: unknown, value: unknown) => (key === 'lineSpacing' || key === 'font') && (READING_PREFS[key] as readonly unknown[]).includes(value);
export function webviewMessage(input: unknown): input is WebviewMessage {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return false;
  const m = input as Record<string, unknown>;
  if (typeof m.type !== 'string') return false;
  if (simple.has(m.type)) return true;
  if (requested.has(m.type)) return integer(m.requestId);
  switch (m.type) {
    case 'addGhostNote': return integer(m.requestId) && str(m.id, 36) &&
      /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(m.id) &&
      integer(m.from) && integer(m.to) && integer(m.hash) &&
      Number(m.hash) <= 0xffffffff && Number(m.to) > Number(m.from) &&
      str(m.text, 16384) && m.text.length === Number(m.to) - Number(m.from) &&
      (m.kind === 'todo' || m.kind === 'bug' || m.kind === 'question') && str(m.note, 2000) && !!m.note.trim();
    case 'updateGhostNote': return integer(m.requestId) && str(m.id, 4096) && str(m.note, 2000) && !!m.note.trim();
    case 'actOnGhostNote': return integer(m.requestId) && str(m.id, 4096) && (m.action === 'resolve' || m.action === 'delete');
    case 'openWish': return str(m.id, 255);
    case 'edit': return markdown(m.markdown) && integer(m.baseVersion) && (m.revision === undefined || integer(m.revision));
    case 'recoverDraft': return markdown(m.markdown) && (m.requestId === undefined || integer(m.requestId));
    case 'setPageWidth': return PAGE_WIDTH_PRESETS.some(p => p === m.width);
    case 'textSize': return m.action === 'larger' || m.action === 'smaller' || m.action === 'reset';
    case 'setReadingPref': return readingPref(m.key, m.value);
    case 'setReadingMode':
    case 'setParagraphFocus': return typeof m.enabled === 'boolean';
    case 'scroll': return integer(m.line);
    case 'readingPosition': return isReadingPosition(m.position);
    case 'showSource': return m.line === undefined || integer(m.line);
    case 'openLink': return str(m.href, MAX_LINK_LENGTH);
    case 'compareOpenLink': return (m.side === 'original' || m.side === 'modified') && str(m.href, MAX_LINK_LENGTH);
    case 'copyClaudeReference':
    case 'sendSelectionToAi': return (m.type === 'sendSelectionToAi' || integer(m.requestId)) && integer(m.from) && integer(m.to) &&
      Number(m.from) > 0 && Number(m.to) >= Number(m.from) && integer(m.hash) && Number(m.hash) <= 0xffffffff;
    case 'changesOpenCommit': return commit(m.commit);
    case 'changesStatus': return integer(m.current) && integer(m.total);
    case 'compareScroll': return typeof m.enabled === 'boolean';
    case 'openDiagramTab': return integer(m.index) && markdown(m.text);
    case 'copyText': return markdown(m.text);
    case 'copyHeadingLink': return str(m.slug, 8192);
    case 'getLinkInfo': return integer(m.requestId) && str(m.href, 8192);
    case 'readTemplate': return integer(m.requestId) && str(m.path, 8192);
    case 'checkLinks': return integer(m.requestId) && Array.isArray(m.hrefs) && m.hrefs.length <= 1000 && m.hrefs.every(h => str(h, 8192));
    case 'imageAction': return integer(m.requestId) && typeof m.action === 'string' && imageActions.has(m.action) && str(m.src, 8192);
    case 'saveImage': return integer(m.requestId) && str(m.name, 255) && str(m.mime, 80) && str(m.data, 12 * MAX_BYTES);
    case 'exportPdf': return str(m.html, 64 * MAX_BYTES) && str(m.title, 4096) && warnings(m.warnings);
    case 'savePageExport': return (m.kind === 'googleMarkdown' || m.kind === 'docx' || m.kind === 'googleDocs')
      && (m.kind === 'googleMarkdown' || Array.isArray(m.nodes) && m.nodes.length <= 40000) && warnings(m.warnings);
    default: return false;
  }
}
