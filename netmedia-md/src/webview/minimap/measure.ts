// Reads the editor's rendered block layout for the minimap in one pass (rects, text, cached font metrics): text blocks,
// images and diagrams, and track-changes marks. Read only: never writes to the editor DOM or the document.
import type { Box, BoxKind, Leaf, LeafKind } from './geometry';

export interface DocLayout {
  leaves: Leaf[];
  boxes: Box[];
  diagrams: DiagramBox[];
  /** Inline changes tint the text under them; block changes only mark the gutter. */
  changes: Box[];
  inlineChanges: Box[];
  scrollHeight: number;
  bodyLineHeight: number;
  bodyCharPx: number;
  maxLeafHeight: number;
}

const LEAF = 'h1, h2, h3, h4, h5, h6, p, pre, td, th, li';
/** Removed text a change widget places straight into a list or the page (no paragraph around it). */
const LOOSE = 'span.md-change-removed.ProseMirror-widget';
/** Text a leaf shows itself: an `li` counts only its own inline text (items without a paragraph, as in removed-change widgets). */
function leafText(el: Element): string | null {
  if (el.tagName === 'PRE') return codeText(el);
  if (el.tagName === 'SPAN') return el.parentElement?.closest(LEAF + ', .md-change-removed') ? null : (el.textContent ?? '');
  if (el.tagName !== 'LI') return el.textContent ?? '';
  if (el.querySelector(':scope > p, :scope > pre, :scope > table, :scope > div')) return null;
  let text = '';
  for (const n of el.childNodes) if (!(n instanceof Element && /^(UL|OL)$/.test(n.tagName))) text += n.textContent ?? '';
  return text.trim() ? text : null;
}
/** Code a block shows, without its widgets (line-number gutter, Copy button), which sit inside the code element. */
function codeText(pre: Element): string {
  let text = '';
  const walker = document.createTreeWalker(pre.querySelector('code') ?? pre, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (!n.parentElement?.closest(CODE_WIDGETS)) text += n.nodeValue ?? '';
  return text;
}
const CODE_WIDGETS = '.md-lines, .md-copy';
export interface DiagramBox extends Box { svg: SVGSVGElement | null }
const BOX = 'img, hr, .md-preview-surface';
const BLOCK_CHANGE: Record<string, BoxKind> = { added: 'added', removed: 'removed', changed: 'changed', moved: 'moved' };

/** Average glyph width per px of font size, per font family (measured once). */
const glyphRatio = new Map<string, number>();
let measureCtx: CanvasRenderingContext2D | null | undefined;
const SAMPLE = 'The quick brown fox jumps over the lazy dog, then reads 1234567890 lines of text.';
function charPx(fontSize: number, family: string, weight: string): number {
  const key = weight + ' ' + family;
  let ratio = glyphRatio.get(key);
  if (ratio === undefined) {
    measureCtx ??= document.createElement('canvas').getContext('2d');
    if (measureCtx) {
      measureCtx.font = `${weight} 100px ${family}`;
      ratio = measureCtx.measureText(SAMPLE).width / SAMPLE.length / 100;
    }
    if (!ratio || !Number.isFinite(ratio)) ratio = 0.5; // jsdom / no canvas
    glyphRatio.set(key, ratio);
  }
  return fontSize * ratio;
}

interface Metrics { charPx: number; lineHeight: number; padTop: number; padLeft: number }
function metricsOf(el: Element): Metrics {
  const s = getComputedStyle(el);
  const fontSize = parseFloat(s.fontSize) || 16;
  const line = parseFloat(s.lineHeight);
  return {
    charPx: charPx(fontSize, s.fontFamily, s.fontWeight),
    lineHeight: Number.isFinite(line) && line > 0 ? line : fontSize * 1.2,
    padTop: (parseFloat(s.paddingTop) || 0) + (parseFloat(s.borderTopWidth) || 0),
    padLeft: (parseFloat(s.paddingLeft) || 0) + (parseFloat(s.borderLeftWidth) || 0),
  };
}

function codeMetrics(pre: Element): Metrics {
  const own = metricsOf(pre);
  return { ...metricsOf(pre.querySelector('code') ?? pre), padTop: own.padTop, padLeft: own.padLeft };
}

function kindOf(el: Element): LeafKind {
  const tag = el.tagName;
  if (tag === 'PRE') return 'code';
  if (tag === 'TD' || tag === 'TH') return 'table';
  if (tag.length === 2 && tag[0] === 'H') return 'heading';
  return el.closest('blockquote') ? 'quote' : 'text';
}

/** Measure the editor content (`root` = the ProseMirror element). Font metrics are cached per tag and kind for one pass. */
export function measureDocument(root: HTMLElement): DocLayout {
  const scrollY = window.scrollY;
  const column = root.getBoundingClientRect();
  const left = column.left;
  const inColumn = (r: DOMRect) => r.width > 0 && r.height > 0 && r.right > left && r.left < column.right;
  const page = (r: DOMRect) => ({ top: r.top + scrollY, left: r.left - left, width: r.width, height: r.height });
  const metrics = new Map<string, Metrics>();
  const leaves: Leaf[] = [];
  const boxes: Box[] = [];
  const diagrams: DiagramBox[] = [];
  let maxLeafHeight = 0;
  for (const el of root.querySelectorAll(LEAF + ', ' + LOOSE)) {
    if (el.closest('.md-mermaid-block .md-preview-surface')) continue;
    if (el.tagName === 'P' && el.parentElement?.closest('td, th, pre')) continue;
    const text = leafText(el);
    if (text === null) continue;
    const r = el.getBoundingClientRect();
    if (!inColumn(r)) continue;
    const kind = kindOf(el);
    const key = el.tagName + kind;
    let m = metrics.get(key);
    // Code: font and line height from the code element, padding (language bar, line-number gutter) from the pre box.
    if (!m) { m = el.tagName === 'PRE' ? codeMetrics(el) : metricsOf(el); metrics.set(key, m); }
    const box = page(r);
    if (kind === 'code') boxes.push({ ...box, kind: 'codeBand' });
    const pre = kind === 'code' && !document.body.classList.contains('md-code-wrap');
    leaves.push({ ...box, text, kind, charPx: m.charPx, lineHeight: m.lineHeight, padTop: m.padTop, padLeft: el.tagName === 'PRE' ? m.padLeft : 0, pre });
    maxLeafHeight = Math.max(maxLeafHeight, r.height);
  }
  for (const el of root.querySelectorAll(BOX)) {
    if (el.parentElement?.closest(BOX) || el.closest('.md-mermaid-block')) continue;
    const r = el.getBoundingClientRect();
    if (inColumn(r)) boxes.push({ ...page(r), kind: 'box', image: el instanceof HTMLImageElement ? el : undefined });
  }
  for (const block of root.querySelectorAll('.md-mermaid-block')) {
    const surface = block.querySelector(':scope > .md-preview-surface');
    const svg = surface?.querySelector<SVGSVGElement>('.md-preview-artwork > svg') ?? null;
    const bounds = surface?.getBoundingClientRect();
    const r = bounds && inColumn(bounds) ? bounds : block.getBoundingClientRect();
    if (inColumn(r)) diagrams.push({ ...page(r), kind: 'box', svg });
  }
  const changes: Box[] = [];
  const inlineChanges: Box[] = [];
  for (const el of root.querySelectorAll<HTMLElement>('.md-change-block[data-kind]')) {
    const kind = BLOCK_CHANGE[el.dataset.kind ?? ''];
    const r = el.getBoundingClientRect();
    if (kind && r.height > 0) changes.push({ ...page(r), kind });
  }
  for (const el of root.querySelectorAll('.md-change-inserted, .md-change-removed, .md-change-deletion')) {
    const kind: BoxKind = el.classList.contains('md-change-inserted') ? 'added' : 'removed';
    for (const r of el.getClientRects()) {
      if (r.height <= 0) continue;
      const box = { ...page(r), kind };
      inlineChanges.push(box);
      changes.push(box);
    }
  }
  const body = metricsOf(root);
  const byTop = (a: { top: number }, b: { top: number }) => a.top - b.top;
  return {
    leaves: leaves.sort(byTop), boxes: boxes.sort(byTop), diagrams: diagrams.sort(byTop), changes: changes.sort(byTop), inlineChanges: inlineChanges.sort(byTop),
    scrollHeight: document.documentElement.scrollHeight,
    bodyLineHeight: body.lineHeight, bodyCharPx: body.charPx, maxLeafHeight,
  };
}
