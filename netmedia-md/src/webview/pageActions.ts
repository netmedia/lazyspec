// Page actions: copy as rich text (HTML + markdown), copy as markdown, export a print-ready page (PDF via the browser;
// Mermaid blocks are drawn in the print palette).
// Triggered from the bubble's ⋯ menu, the block menu, or a VS Code command (`pageAction`, whole page).
// The HTML always comes from the document (DOMSerializer on a fragment), never from the live DOM with its widgets.
import { shortcutLabel } from './shortcuts';
import type { Editor } from '@tiptap/core';
import { DOMSerializer, Fragment } from '@tiptap/pm/model';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import type { ExportWarnings, OfficeExport, PageAction } from '../protocol';
import { post } from './bridge';
import { composeBody, docFromJSON, serializeBlocks } from './markdown/markdown';
import { languageLabel } from './markdown/nodes/code';
import { collectHeadings } from './outline/headings';
import { css } from './styles';
import { fontFaces } from './fonts';
import { toast } from './toast';
import { copyDocPathToast } from './pathBar';
import { svg } from './menus/popup';
import type { PopItem } from './menus/popup';
import { renderMermaid } from './preview/mermaid';
import type { RenderResult } from './diagram/index';
import { wordNodes } from './wordExport';

// ── markdown ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** Markdown of a fragment of the document (a slice, a block or the whole page). */
export function fragmentMarkdown(frag: Fragment): string {
  const content = frag.toJSON() ?? [];
  const blocks = content.length && frag.firstChild!.isInline ? [{ type: 'paragraph', content }] : content;
  try {
    return serializeBlocks(docFromJSON({ type: 'doc', content: blocks })).filter(Boolean).join('\n\n');
  } catch {
    return frag.textBetween(0, frag.size, '\n\n', '\n'); // a slice that is no valid fragment (e.g. loose list items)
  }
}

const pageMarkdown = (doc: PMNode) => composeBody(doc).text.replace(/\n+$/, '');

// ── HTML ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const LINE = '#d0d7de';
const MONO = "ui-monospace,SFMono-Regular,Menlo,Consolas,'Courier New',monospace";
/** Inline styles so Outlook, Word and Teams keep the structure (they drop <style> and classes). */
const RICH_STYLE: Record<string, string> = {
  table: `border-collapse:collapse;border:1px solid ${LINE};margin:0 0 12px`,
  th: `border:1px solid ${LINE};padding:6px 10px;background:#f6f8fa;font-weight:600;text-align:left;vertical-align:top`,
  td: `border:1px solid ${LINE};padding:6px 10px;vertical-align:top`,
  pre: `font-family:${MONO};font-size:13px;background:#f6f8fa;border:1px solid ${LINE};padding:10px 12px;white-space:pre-wrap;margin:0 0 12px`,
  blockquote: `border-left:4px solid ${LINE};margin:0 0 12px;padding:0 14px;color:#59636e`,
  hr: `border:0;border-top:1px solid ${LINE};margin:16px 0`,
  p: 'margin:0 0 10px',
  mark: 'background:#fff8c5',
  ins: 'background:#C6EFCE;color:#000;text-decoration:none',
  del: 'background:#FFC7CE;color:#000;text-decoration:line-through',
  img: 'max-width:100%',
};
const ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i;
const REMOTE = /^(https?:|data:)/i;

/** Document nodes → a detached element, with no widgets, node views or decorations. */
function render(frag: Fragment, schema: Schema): HTMLElement {
  const root = document.createElement('div');
  root.append(DOMSerializer.fromSchema(schema).serializeFragment(frag));
  // Local images: remember the source as written. The rendered src is a webview-only URI that no browser or mail client
  // can load; the host inlines the file on export.
  const srcs: string[] = [];
  frag.descendants((n) => { if (n.type.name === 'image') srcs.push(String(n.attrs.src ?? '')); });
  root.querySelectorAll('img').forEach((img, i) => { if (srcs[i] && !REMOTE.test(srcs[i])) img.setAttribute('data-md-src', srcs[i]); });
  return root;
}

/** Shared cleanup: task items, alert labels, empty paragraphs, node-view leftovers. */
function tidy(root: HTMLElement) {
  root.querySelectorAll('li[data-type="taskItem"]').forEach((li) => {
    const box = li.querySelector('input[type="checkbox"]');
    const done = li.getAttribute('data-checked') === 'true' || (box as HTMLInputElement | null)?.checked === true;
    li.querySelector(':scope > label')?.remove();
    const first = li.querySelector('p') ?? li;
    first.prepend(document.createTextNode(done ? '☑ ' : '☐ '));
    li.parentElement?.setAttribute('style', 'list-style:none;padding-left:4px');
  });
  root.querySelectorAll('blockquote').forEach((q) => {
    const p = q.querySelector('p');
    const m = p && ALERT.exec(p.textContent ?? '');
    const t = m && p.firstChild?.nodeType === Node.TEXT_NODE ? p.firstChild : null;
    if (m && t) {
      const b = document.createElement('strong');
      b.textContent = m[1][0] + m[1].slice(1).toLowerCase();
      t.textContent = (t.textContent ?? '').slice(m[0].length);
      p.prepend(b, document.createElement('br'));
    }
  });
  root.querySelectorAll('colgroup').forEach((c) => c.remove());
  root.querySelectorAll('p').forEach((p) => { if (!p.childNodes.length) p.remove(); });
}

/** Semantic HTML with light inline styles for the clipboard. No classes, ids or data attributes. */
export function richHtml(frag: Fragment, schema: Schema): string {
  const root = render(frag, schema);
  tidy(root);
  root.querySelectorAll('img[data-md-src]').forEach((img) => img.replaceWith(`[${img.getAttribute('alt') || 'image'}]`));
  root.querySelectorAll('*').forEach((e) => {
    const own = e.getAttribute('style');
    const inPre = !!e.closest('pre');
    let style = RICH_STYLE[e.localName] ?? '';
    if (e.localName === 'code') style = inPre ? `font-family:${MONO}` : `font-family:${MONO};font-size:90%;background:#eff1f3;padding:1px 4px;border-radius:3px`;
    if (e.localName === 'p' && e.closest('li, td, th')) style = 'margin:0';
    for (const a of Array.from(e.attributes)) if (a.name === 'class' || a.name === 'id' || a.name.startsWith('data-') || a.name === 'contenteditable' || a.name === 'draggable') e.removeAttribute(a.name);
    if (own || style) e.setAttribute('style', [style, own].filter(Boolean).join(';'));
  });
  return root.innerHTML;
}

// ── export ───────────────────────────────────────────────────────────────────────────────────────────────────────

const PRINT_CSS = `
@page { margin: 18mm; }
html, body { background: #fff !important; }
#editor { max-width: none !important; margin: 0 !important; padding: 0 !important; }
.md-page { font-size: 11pt; }
.md-page h1, .md-page h2, .md-page h3 { break-after: avoid; }
.md-page pre, .md-page blockquote, .md-page table, .md-page img, .md-page tr { break-inside: avoid; }
.md-page pre, .md-page pre code { white-space: pre-wrap !important; overflow-wrap: anywhere; overflow: visible !important; }
.md-page pre:not([data-lang]) { padding-top: 14px !important; }
.md-pathbar, .md-copy, .md-lines, .md-outline, .md-bubble, .md-handle, .md-toast { display: none !important; }
.md-print-diagram { margin: 1.2em 0; text-align: center; break-inside: avoid; }
.md-print-diagram svg { max-width: 100% !important; height: auto; }
.md-print-diagram * { animation: none !important; }
@media print {
  .md-print-diagram { display: flow-root; break-inside: avoid-page; }
  /* Reserve room for figure spacing and page margins, even on landscape paper. */
  .md-page p:has(img) { break-inside: avoid-page; }
  .md-print-diagram > svg, .md-page img {
    height: auto !important; object-fit: contain;
    max-width: 100% !important; max-height: calc(100vh - 44mm) !important;
  }
  .md-print-diagram > svg { display: block; margin-inline: auto; width: auto !important; }
}
@media screen { #editor { max-width: 52rem !important; margin: 0 auto !important; padding: 24px !important; } }
`;

/** First h1's text, else "Document". */
export const pageTitle = (doc: PMNode) => collectHeadings(doc).find((h) => h.level === 1)?.text || 'Document';

/** A standalone, print-ready page: light palette, the editor's stylesheet, then the print script. */
export function exportPage(bodyHtml: string, title: string, nonce = crypto.randomUUID().replace(/-/g, '')): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: https: http:; style-src 'unsafe-inline'; font-src data:; script-src 'nonce-${nonce}'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}</title>
<style>${fontFaces}\n${css}\n${PRINT_CSS}</style></head>
<body class="vscode-light"><div id="editor"><div class="md-page"><div class="ProseMirror">${bodyHtml}</div></div></div>
<script nonce="${nonce}">addEventListener('load',()=>setTimeout(print,300))</script>
</body></html>`;
}

/** The page's document HTML for export; link targets that could run code are dropped (the page opens from a file: URL). */
export function exportBody(frag: Fragment, schema: Schema): string {
  const root = render(frag, schema);
  tidy(root);
  root.querySelectorAll('a[href]').forEach((a) => { if (!/^(https?:|mailto:|#|[^:]*$)/i.test((a.getAttribute('href') ?? '').trim())) a.removeAttribute('href'); });
  root.querySelectorAll('img[data-md-src]').forEach((img) => img.removeAttribute('src'));
  root.querySelectorAll('pre > code[class*="language-"]').forEach((c) => {
    const lang = /language-(\S+)/.exec(c.className)?.[1];
    if (lang) c.parentElement!.setAttribute('data-lang', languageLabel(lang)); // the language name the editor shows on the block
  });
  return root.innerHTML;
}

// ── clipboard ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Put html + plain text on the clipboard. Async clipboard first; a one-shot `copy` event as the fallback. */
export async function writeRich(html: string, text: string): Promise<boolean> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
    return true;
  } catch {
    const onCopy = (e: ClipboardEvent) => { e.preventDefault(); e.clipboardData?.setData('text/html', html); e.clipboardData?.setData('text/plain', text); };
    document.addEventListener('copy', onCopy, { once: true, capture: true });
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      document.removeEventListener('copy', onCopy, true);
    }
  }
}

// ── actions ──────────────────────────────────────────────────────────────────────────────────────────────────────

export const pageFragment = (editor: Editor) => editor.state.doc.content;
export const selectionFragment = (editor: Editor) => editor.state.selection.content().content;
export const blockFragment = (node: PMNode) => Fragment.from(node);

export async function copyRichText(editor: Editor, frag: Fragment = pageFragment(editor)) {
  if (!frag.size) { toast('Nothing to copy'); return; }
  const ok = await writeRich(richHtml(frag, editor.schema), fragmentMarkdown(frag));
  toast(ok ? 'Copied as rich text' : 'Could not copy: the clipboard is not available here');
}

export function copyMarkdownText(editor: Editor, frag?: Fragment) {
  const text = frag ? fragmentMarkdown(frag) : pageMarkdown(editor.state.doc);
  if (!text.trim()) { toast('Nothing to copy'); return; }
  post({ type: 'copyText', text });
  toast('Copied as markdown');
}

export function exportPdf(editor: Editor): Promise<void> {
  const doc = editor.state.doc;
  const title = pageTitle(doc);
  const body = exportBody(doc.content, editor.schema);
  const send = (html: string) => {
    const warnings: ExportWarnings = {
      diagramsAsSource: html.match(/<code\b[^>]*class="language-mermaid"/g)?.length,
      reducedGraphics: Array.from(html.matchAll(/<svg\b[^>]*\sviewBox="([^"]+)"/gi))
        .map(match => match[1].trim().split(/[\s,]+/).map(Number))
        .filter(v => v[2] > 1300 || v[3] > 1700).length,
    };
    post({ type: 'exportPdf', html: exportPage(html, title), title, warnings });
    toast('Opening the print page in your browser…');
  };
  if (!/class="language-mermaid"/.test(body)) { send(body); return Promise.resolve(); }
  return withPrintDiagrams(body).then(send);
}

/** Mermaid blocks become drawings in the print palette (black on white, never the editor's dark theme). A block that
 *  does not render keeps its source, so nothing is lost from the page. */
export async function withPrintDiagrams(body: string, draw: (src: string) => Promise<RenderResult> = (s) => renderMermaid(s, 'print')): Promise<string> {
  const t = document.createElement('template');
  t.innerHTML = body;
  for (const code of t.content.querySelectorAll<HTMLElement>('pre > code.language-mermaid')) {
    const r = await draw(code.textContent ?? '');
    if (r.error !== undefined || !r.svg) continue;
    const fig = document.createElement('figure');
    fig.className = 'md-print-diagram';
    fig.innerHTML = r.svg; // mermaid output, DOMPurify-sanitised (securityLevel 'strict'); the host hardens the page again
    const svg = fig.querySelector(':scope > svg');
    const bounds = svg?.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number);
    if (bounds?.length === 4 && bounds.every(Number.isFinite) && bounds[2] > 0 && bounds[3] > 0) {
      // Mermaid often supplies width="100%" only. Intrinsic dimensions let print shrink both axes together.
      svg?.setAttribute('width', String(bounds[2]));
      svg?.setAttribute('height', String(bounds[3]));
    }
    code.parentElement!.replaceWith(fig);
  }
  return t.innerHTML;
}

/** GitHub slug of the heading starting at `pos`, or undefined for other nodes and empty headings. */
export const headingSlug = (doc: PMNode, pos: number) => collectHeadings(doc).find((h) => h.pos === pos)?.slug;

async function saveOfficeExport(editor: Editor, kind: OfficeExport) {
  if (kind === 'googleMarkdown') {
    window.dispatchEvent(new Event('md-flush'));
    post({ type: 'savePageExport', kind });
    return;
  }
  try {
    toast('Preparing the Word document…');
    const doc = editor.state.doc;
    const warnings: ExportWarnings = {};
    const nodes = await wordNodes(exportBody(doc.content, editor.schema), warnings);
    post({ type: 'savePageExport', kind, nodes, warnings });
  } catch {
    toast('Could not prepare the Word document');
  }
}

/** VS Code commands: always the whole page. */
export function runPageAction(editor: Editor, action: Exclude<PageAction, 'toggleReadingMode' | 'backToReadingPosition'>): void {
  if (action === 'copyPath') void copyDocPathToast();
  else if (action === 'copyRich') void copyRichText(editor);
  else if (action === 'copyMarkdown') copyMarkdownText(editor);
  else if (action === 'exportPdf') void exportPdf(editor);
  else if (action === 'find') window.dispatchEvent(new Event('md-find'));
  else void saveOfficeExport(editor, action);
}

// ── menu items (bubble ⋯ menu, block menu) ─────────────────────────────────────────────────────────────────────

const ICON = {
  copy: () => svg('M9 9h10v10H9z', 'M5 15V5h10'),
  link: () => svg('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1', 'M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1'),
  pdf: () => svg('M12 4v11', 'M7.5 10.5L12 15l4.5-4.5', 'M4 19h16'),
};

/** "Copy as rich text" / "Copy as markdown" for a fragment (a selection or one block). */
export function copyItems(editor: Editor, frag: () => Fragment, section: string | undefined, close: () => void): PopItem[] {
  return [
    { section, title: 'Copy as rich text', icon: ICON.copy(), hint: shortcutLabel('copyRichText'), run: () => { close(); void copyRichText(editor, frag()); } },
    { section, title: 'Copy as markdown', icon: ICON.copy(), run: () => { close(); copyMarkdownText(editor, frag()); } },
  ];
}

/** "Copy link to this block" for the heading starting at `pos`; nothing for any other block. */
export function headingLinkItems(editor: Editor, pos: number | undefined, section: string | undefined, close: () => void): PopItem[] {
  const slug = pos === undefined ? undefined : headingSlug(editor.state.doc, pos);
  return slug ? [{ section, title: 'Copy link to this block', icon: ICON.link(), run: () => { close(); post({ type: 'copyHeadingLink', slug }); } }] : [];
}

/** The bubble's ⋯ menu: copy the selection, export the page, link to the heading the selection is in. */
export function bubbleMoreItems(editor: Editor, close: () => void): PopItem[] {
  const { $from, $to } = editor.state.selection;
  const inHeading = $from.parent.type.name === 'heading' && $from.sameParent($to);
  const office: { title: string; kind: OfficeExport }[] = document.getElementById('editor')?.dataset.mode === 'drive' ? [] : [
    { title: 'Export to Word (.docx)…', kind: 'docx' },
    { title: 'Export for Google Docs (formatted copy)…', kind: 'googleDocs' },
    { title: 'Export for Google Docs (Markdown)…', kind: 'googleMarkdown' },
  ];
  return [
    ...copyItems(editor, () => selectionFragment(editor), undefined, close),
    { section: 'Export page', title: 'Export page as PDF…', icon: ICON.pdf(), run: () => { close(); void exportPdf(editor); } },
    ...office.map(({ title, kind }) => ({ title, icon: ICON.pdf(), run: () => { close(); void saveOfficeExport(editor, kind); } })),
    ...headingLinkItems(editor, inHeading ? $from.before() : undefined, undefined, close),
    ...(document.getElementById('editor')?.dataset.mode === 'edit' ? [{ section: 'Page', title: 'Copy path', icon: ICON.link(), run: () => { close(); void copyDocPathToast(); } }] : []),
  ];
}
