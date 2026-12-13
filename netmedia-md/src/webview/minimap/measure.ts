// Reads the editor's rendered block layout for the minimap in one pass (rects, text, cached font metrics): text blocks,
// images and diagrams, structure marks (quotes, callouts, tables, lists, tasks, toggles, properties, raw blocks), and
// track-changes marks. Read only: never writes to the editor DOM or the document.
import type { ChangeKind } from '../changes/types';
import type { Bounds, Box, ColourRange, Leaf, LeafKind, Mark, RunColour, Tone } from './geometry';
import { headingPaths, type HeadingPath, type SectionHeading } from './lens';
import { diagramLabel, firstLabelLine } from './artworkLabels';
import { measureMarkers, type Marker } from './measureMarkers';

export interface ChangeBand extends Bounds { kind: ChangeKind; block?: true; inline?: number }

export interface DocLayout {
  leaves: Leaf[];
  boxes: Box[];
  diagrams: DiagramBox[];
  marks: Mark[];
  markers: Marker[];
  headings: HeadingPath[];
  title?: string;
  changes: ChangeBand[];
  maxChangeHeight: number;
  scrollHeight: number;
  columnWidth: number;
  columnLeft: number;
  bodyLineHeight: number;
  bodyCharPx: number;
  maxLeafHeight: number;
}

const LEAF = 'h1, h2, h3, h4, h5, h6, p, pre, td, th, li, .md-details-summary, .md-directive-title';
/** Removed text a change widget places straight into a list or the page (no paragraph around it). */
const LOOSE = 'span.md-change-removed.ProseMirror-widget';
/** Text a leaf shows itself: an `li` counts only its own inline text (items without a paragraph, as in removed-change widgets). */
function leafText(el: Element): string | null {
  if (el.tagName === 'SPAN') return el.parentElement?.closest(LEAF + ', .md-change-removed') ? null : (el.textContent ?? '');
  if (el.tagName !== 'LI') return el.textContent ?? '';
  if (el.querySelector(':scope > p, :scope > pre, :scope > table, :scope > div')) return null;
  let text = '';
  for (const n of el.childNodes) if (!(n instanceof Element && /^(UL|OL)$/.test(n.tagName))) text += n.textContent ?? '';
  return text.trim() ? text : null;
}
type TextStyle = { codeClass?: string; ink?: RunColour };

/** Use the rendered inline content, skipping review widgets and Markdown code delimiters. */
function headingText(heading: Element): string {
  const read = (node: Node): string => {
    if (!(node instanceof Element)) return node.textContent ?? '';
    if (node.matches('.ProseMirror-widget, .md-change-removed')) return '';
    if (node.tagName === 'BR') return ' ';
    if (node.tagName === 'IMG') return node.getAttribute('alt') ?? '';
    return Array.from(node.childNodes, read).join('');
  };
  return read(heading).replace(/`/g, '').replace(/\s+/g, ' ').trim();
}

/** Read code or callout text and its colour ranges together, skipping non-content subtrees. */
function styledText(el: Element, omit: string, styleOf: (el: Element, inherited?: TextStyle) => TextStyle | undefined) {
  let text = '';
  const colours: ColourRange[] = [];
  const read = (parent: Element, inherited?: TextStyle) => {
    for (const n of parent.childNodes) {
      if (n instanceof Element) {
        if (!n.matches(omit)) read(n, styleOf(n, inherited));
      } else if (n.nodeType === Node.TEXT_NODE && n.nodeValue) {
        const start = text.length;
        text += n.nodeValue;
        if (!inherited?.ink) continue;
        const last = colours.at(-1);
        if (last?.style === inherited.ink && last.end === start) last.end = text.length;
        else colours.push({ start, end: text.length, style: inherited.ink });
      }
    }
  };
  read(el);
  return colours.length ? { text, colours } : { text };
}
export interface DiagramBox extends Box { svg: SVGSVGElement | null; source?: string; surface?: Box }
const PREVIEW = '.md-preview-block, .md-preview-surface';
const BOX = 'img, .md-img-broken, .md-preview-block, .md-preview-surface';
const TONES = new Set<string>(['note', 'tip', 'important', 'warning', 'caution']);
function toneOf(el: Element): Tone {
  for (const c of el.classList) if (c.startsWith('md-alert-') && TONES.has(c.slice(9))) return c.slice(9) as Tone;
  return 'note';
}
const BLOCK_CHANGE = '.md-change-block[data-kind], .md-change-deletion';
const INLINE_CHANGE = '.md-change-inserted, .md-change-removed';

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

interface Metrics {
  charPx: number; lineHeight: number; padTop: number; padLeft: number;
  heading?: { padBottom: number; divider?: string };
}
function metricsOf(el: Element, heading = false): Metrics {
  const s = getComputedStyle(el);
  const fontSize = parseFloat(s.fontSize) || 16;
  const line = parseFloat(s.lineHeight);
  return {
    charPx: charPx(fontSize, s.fontFamily, s.fontWeight),
    lineHeight: Number.isFinite(line) && line > 0 ? line : fontSize * 1.2,
    padTop: (parseFloat(s.paddingTop) || 0) + (parseFloat(s.borderTopWidth) || 0),
    padLeft: (parseFloat(s.paddingLeft) || 0) + (parseFloat(s.borderLeftWidth) || 0),
    ...(heading && { heading: {
      padBottom: (parseFloat(s.paddingBottom) || 0) + (parseFloat(s.borderBottomWidth) || 0),
      divider: parseFloat(s.borderBottomWidth) > 0 && s.borderBottomStyle !== 'none' &&
        s.borderBottomStyle !== 'hidden' ? s.borderBottomColor : undefined,
    } }),
  };
}

function codeMetrics(pre: Element): Metrics {
  const own = metricsOf(pre);
  return { ...metricsOf(pre.querySelector('code') ?? pre), padTop: own.padTop, padLeft: own.padLeft };
}

function kindOf(el: Element): LeafKind {
  const tag = el.tagName;
  if (tag === 'PRE') return el.hasAttribute('data-raw') ? 'raw' : 'code';
  if (tag === 'TH') return 'table';
  if (tag === 'TD') return 'text';
  if (tag.length === 2 && tag[0] === 'H') return 'heading';
  const quote = el.closest('blockquote');
  return quote && !quote.classList.contains('md-alert') ? 'quote' : 'text';
}

function rawKind(text: string): Mark['kind'] {
  const start = text.trimStart();
  if (start.startsWith('[^')) return 'footnote';
  if (start.startsWith('$$')) return 'math';
  return start.startsWith('<') ? 'html' : 'raw';
}

/** Measure the editor content (`root` = the ProseMirror element). Font metrics are cached per tag and kind for one pass. */
export function measureDocument(root: HTMLElement): DocLayout {
  const scrollY = window.scrollY;
  const column = root.getBoundingClientRect();
  const left = column.left;
  const inColumn = (r: DOMRect) => r.width > 0 && r.height > 0 && r.right > left && r.left < column.right;
  const page = (r: DOMRect) => ({ top: r.top + scrollY, left: r.left - left, width: r.width, height: r.height });
  const metrics = new Map<string, Metrics>();
  const tokenStyles = new Map<string, TextStyle>();
  const tokenStyle = (el: Element, inherited?: TextStyle) => {
    if (el.tagName !== 'SPAN' || !/(^|\s)hljs-/.test(el.className)) return inherited;
    // Include highlighted ancestors because some token rules depend on context and others inherit their colour.
    const codeClass = inherited?.codeClass ? `${inherited.codeClass} > ${el.className}` : el.className;
    let style = tokenStyles.get(codeClass);
    if (!style) {
      const colour = getComputedStyle(el).color;
      style = { codeClass, ink: colour ? { colour } : inherited?.ink };
      tokenStyles.set(codeClass, style);
    }
    return style;
  };
  const leaves: Leaf[] = [];
  const boxes: Box[] = [];
  const diagrams: DiagramBox[] = [];
  const marks: Mark[] = [];
  const brokenImages: Bounds[] = [];
  const headings: SectionHeading[] = [];
  let title: string | undefined;
  let maxLeafHeight = 0;
  const addLeaf = (leaf: Leaf) => {
    leaves.push(leaf);
    maxLeafHeight = Math.max(maxLeafHeight, leaf.height);
  };
  const body = metricsOf(root);
  for (const el of root.querySelectorAll(LEAF + ', ' + LOOSE)) {
    if (el.closest('.md-preview-surface')) continue;
    if (el.tagName === 'P' && el.parentElement?.closest('td, th, pre')) continue;
    const kind = kindOf(el);
    const level = kind === 'heading' ? Number(el.tagName[1]) : 0;
    const heading = level ? headingText(el) : undefined;
    const section = !!heading && !el.closest('.md-change-deletion');
    if (!title && section && el.tagName === 'H1') title = heading;
    const r = el.getBoundingClientRect();
    if (!inColumn(r)) continue;
    const alert = kind === 'text' ? el.closest('blockquote') : null;
    let content: { text: string; colours?: ColourRange[] };
    if (el.tagName === 'PRE') {
      content = styledText(el.querySelector(':scope > code') ?? el, '.md-lines, .md-copy', kind === 'code' ? tokenStyle : () => undefined);
    } else if (alert?.classList.contains('md-alert') && el.tagName === 'P') {
      const label: TextStyle = { ink: { kind: toneOf(alert) } };
      content = styledText(el, '.md-alert-syntax', (child, inherited) => child.classList.contains('md-alert-label') ? label : inherited);
    } else {
      const text = leafText(el);
      if (text === null) continue;
      content = { text };
    }
    const key = el.tagName + kind;
    let m = metrics.get(key);
    // Code: font and line height from the code element, padding (language bar, line-number gutter) from the pre box.
    if (!m) { m = el.tagName === 'PRE' ? codeMetrics(el) : metricsOf(el, !!level); metrics.set(key, m); }
    const box = page(r);
    if (section) headings.push({ top: box.top, level, text: heading });
    if (kind === 'code') boxes.push({ ...box, kind: 'codeBand' });
    if (kind === 'raw') marks.push({ ...box, kind: rawKind(content.text) });
    if (el.matches('h1, h2')) marks.push({ ...box, kind: 'heading' });
    if (!content.text.trim() && el.matches('p, td, th, .md-details-summary') && !el.querySelector('img, .md-img-broken')) {
      marks.push({ ...box, kind: 'empty' });
      continue;
    }
    const pre = kind === 'raw' || (kind === 'code' && !document.body.classList.contains('md-code-wrap'));
    const faded = !!el.closest('li[data-checked="true"]') || undefined;
    addLeaf({ ...box, ...content, kind, ...(heading && m.heading && { heading: { text: heading, level, ...m.heading } }),
      charPx: m.charPx, lineHeight: m.lineHeight, padTop: m.padTop, padLeft: el.tagName === 'PRE' ? m.padLeft : 0, pre, faded });
  }
  for (const el of root.querySelectorAll(BOX)) {
    if (el.parentElement?.closest(BOX) || el.closest('.md-mermaid-block')) continue;
    const r = el.getBoundingClientRect();
    if (!inColumn(r)) continue;
    const box = page(r);
    if (el instanceof HTMLImageElement) {
      boxes.push({ ...box, kind: 'box', image: el, label: firstLabelLine(el.alt) });
    } else if (el.matches('.md-img-broken')) {
      if (!el.closest('.md-change-deletion')) brokenImages.push(box);
      marks.push({ ...box, kind: 'pending' });
      const label = firstLabelLine(el.parentElement?.querySelector<HTMLImageElement>(':scope > img')?.alt);
      if (label) boxes.push({ ...box, kind: 'box', label, placeholder: true });
    } else {
      marks.push({ ...box, kind: 'preview' });
    }
  }
  for (const block of root.querySelectorAll('.md-mermaid-block')) {
    const surface = block.querySelector(':scope > .md-preview-surface');
    const svg = surface?.querySelector<SVGSVGElement>('.md-preview-artwork > svg') ?? null;
    const bounds = surface?.getBoundingClientRect();
    const r = block.getBoundingClientRect();
    if (inColumn(r)) {
      const art = bounds && inColumn(bounds) ? { ...page(bounds), kind: 'box' as const } : undefined;
      const code = block.querySelector(':scope > pre[data-lang="mermaid"] > code');
      const source = code && styledText(code, '.ProseMirror-widget', () => undefined).text;
      const box = page(r);
      diagrams.push({ ...box, kind: 'box', svg, label: diagramLabel(block, source || '', svg),
        ...(source && { source }), ...(art && { surface: art }) });
    }
  }
  const context = { scrollY, left, inColumn, page, charPx: body.charPx, lineHeight: body.lineHeight };
  const { changes, maxChangeHeight } = measureChanges(root, context);
  measureMarks(root, context, marks, addLeaf);
  const byTop = (a: { top: number }, b: { top: number }) => a.top - b.top;
  return {
    leaves: leaves.sort(byTop), boxes: boxes.sort(byTop), diagrams: diagrams.sort(byTop), marks: marks.sort(byTop), changes: changes.sort(byTop), maxChangeHeight,
    markers: measureMarkers(root, context, brokenImages),
    headings: headingPaths(headings.sort(byTop)), title,
    scrollHeight: document.documentElement.scrollHeight,
    columnWidth: column.width, columnLeft: left + window.scrollX,
    bodyLineHeight: body.lineHeight, bodyCharPx: body.charPx, maxLeafHeight,
  };
}

interface MarkContext {
  scrollY: number; left: number; charPx: number; lineHeight: number;
  inColumn: (r: DOMRect) => boolean;
  page: (r: DOMRect) => Bounds;
}

/** Use visual fragments for wrapped inline edits and their containing block for line height and width. */
function measureChanges(root: HTMLElement, c: MarkContext): Pick<DocLayout, 'changes' | 'maxChangeHeight'> {
  const changes: ChangeBand[] = [];
  let maxChangeHeight = 0;
  const add = (band: ChangeBand) => {
    maxChangeHeight = Math.max(maxChangeHeight, band.height);
    changes.push(band);
  };
  const properties = root.closest('.md-page')?.previousElementSibling;
  const blocks = root.querySelectorAll<HTMLElement>(BLOCK_CHANGE);
  const propertyBlocks = properties?.matches('.md-change-properties') ? properties.querySelectorAll<HTMLElement>(BLOCK_CHANGE) : [];
  for (const el of [...blocks, ...propertyBlocks]) {
    const kind = el.classList.contains('md-change-deletion') ? 'removed' : el.dataset.kind;
    if (kind !== 'added' && kind !== 'removed' && kind !== 'changed' && kind !== 'moved') continue;
    const r = el.getBoundingClientRect();
    if (c.inColumn(r)) add({ ...c.page(r), kind, block: true });
  }
  const owners = new Map<Element, { bounds: Bounds; lineHeight: number }>();
  let inline = 0;
  for (const el of root.querySelectorAll(INLINE_CHANGE)) {
    if (el.closest(BLOCK_CHANGE)) continue;
    const owner = el.parentElement?.closest(LEAF) ?? root;
    let line = owners.get(owner);
    if (!line) {
      line = { bounds: c.page(owner.getBoundingClientRect()), lineHeight: metricsOf(owner).lineHeight };
      owners.set(owner, line);
    }
    const kind = el.classList.contains('md-change-inserted') ? 'added' : 'removed';
    for (const r of el.getClientRects()) {
      if (r.height <= 0) continue;
      const y = r.top + c.scrollY;
      const height = Math.max(r.height, line.lineHeight);
      const centred = y - (height - r.height) / 2;
      const { top, left, width, height: blockHeight } = line.bounds;
      add({ top: Math.max(top, Math.min(centred, top + blockHeight - height)), left, width, height, kind, inline });
    }
    inline++;
  }
  return { changes, maxChangeHeight };
}

/** Marks for containers, rules, list items and properties. */
function measureMarks(root: HTMLElement, c: MarkContext, marks: Mark[], addLeaf: (leaf: Leaf) => void) {
  const add = (el: Element | null | undefined, kind: Mark['kind'], extra?: Partial<Mark>) => {
    const r = el?.getBoundingClientRect();
    if (!r || !c.inColumn(r) || el?.closest(PREVIEW)) return;
    const box = c.page(r);
    marks.push({ ...box, kind, ...extra });
  };
  for (const q of root.querySelectorAll('blockquote')) {
    if (q.classList.contains('md-alert')) {
      const tone = toneOf(q);
      add(q, 'callout', { tone });
    } else add(q, 'quote');
  }
  for (const table of root.querySelectorAll('table')) {
    const rows = Array.from(table.rows);
    const first = rows[0];
    add(table, 'table', {
      cols: first ? Array.from(first.cells).slice(0, -1).map(cell => cell.getBoundingClientRect().right - c.left) : [],
      rows: rows.slice(1).map(row => row.getBoundingClientRect().top + c.scrollY),
      head: first?.querySelector('th') ? first.getBoundingClientRect().height : 0,
    });
  }
  for (const list of root.querySelectorAll('ul, ol')) add(list, 'list');
  for (const li of root.querySelectorAll('li')) {
    if (li.closest(PREVIEW)) continue;
    if (li.hasAttribute('data-checked')) {
      add(li.querySelector(':scope > label'), li.getAttribute('data-checked') === 'true' ? 'taskDone' : 'task');
      continue;
    }
    const r = li.getBoundingClientRect();
    if (!c.inColumn(r)) continue;
    const kind = li.parentElement?.tagName === 'OL' ? 'number' : 'bullet';
    marks.push({ top: r.top + c.scrollY, left: r.left - c.left - c.charPx * 2, width: c.charPx, height: Math.min(r.height, c.lineHeight), kind });
  }
  for (const hr of root.querySelectorAll('hr')) add(hr, 'hr');
  for (const toc of root.querySelectorAll('nav[data-managed-toc]')) add(toc, 'toc');
  for (const directive of root.querySelectorAll('.md-directive')) add(directive, 'directive');
  for (const chevron of root.querySelectorAll('.md-details-chevron')) add(chevron, 'chevron');
  const props = root.ownerDocument.querySelector('.md-props');
  if (props && !props.hasAttribute('hidden')) {
    const r = props.getBoundingClientRect();
    if (c.inColumn(r)) {
      const box = c.page(r);
      marks.push({ ...box, kind: 'props' });
      measureProperties(props, c, addLeaf);
    }
  }
}

/** The header and visible key/value controls sit outside ProseMirror. Measure their text in place. */
function measureProperties(props: Element, c: MarkContext, addLeaf: (leaf: Leaf) => void) {
  const metrics = new Map<string, Metrics>();
  const add = (el: Element | null, kind: 'muted' | 'text', text?: string) => {
    if (!el || el.closest('[hidden]')) return;
    const value = (text ?? (el instanceof HTMLInputElement ? el.value : el.textContent ?? '')).trim();
    if (!value) return;
    const r = el.getBoundingClientRect();
    if (!c.inColumn(r)) return;
    const key = `${el.tagName} ${el.className}`;
    let m = metrics.get(key);
    if (!m) { m = metricsOf(el); metrics.set(key, m); }
    const width = Math.max(0, r.width - 2 * m.padLeft);
    const chars = Math.max(1, Math.floor(width / m.charPx));
    addLeaf({ ...c.page(r), text: value.slice(0, chars), kind, charPx: m.charPx, lineHeight: m.lineHeight,
      padTop: Math.max(0, (r.height - m.lineHeight) / 2), padLeft: m.padLeft, pre: true });
  };
  add(props.querySelector('.md-props-label'), 'text');
  add(props.querySelector('.md-props-sum'), 'muted');
  const body = props.querySelector('.md-props-body:not([hidden])');
  for (const row of body?.querySelectorAll('.md-prow') ?? []) {
    add(row.querySelector('[data-part="key"]'), 'muted');
    const value = row.querySelector('[data-part="value"]');
    if (value?.matches('.md-ptags')) {
      for (const tag of value.querySelectorAll('.md-ptag > span, .md-ptag-input')) add(tag, 'text');
    } else if (value?.matches('.md-pcomplex')) {
      add(value.querySelector('.md-pcomplex-text'), 'text');
    } else if (value instanceof HTMLInputElement && value.type === 'checkbox') {
      add(value, 'text', value.checked ? '☑' : '☐');
    } else {
      add(value, 'text');
    }
  }
}
