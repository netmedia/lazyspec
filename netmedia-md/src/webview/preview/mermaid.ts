// Mermaid diagrams for ```mermaid code blocks, through the shared preview block (display only; the source is never touched).
// Mermaid is ~3 MB, so it is a separate bundle (dist/mermaid.js) loaded the first time a document has a mermaid block:
// a <script> carrying the page's CSP nonce, from the URL the host puts in `#editor[data-mermaid]`. No network beyond that file.
// securityLevel 'strict' = DOMPurify-sanitised SVG, no click handlers, no init directives overriding security keys.
// Every render goes through shapes/style.ts styleForRender (render-time symbol styling; the source is never changed), themed
// from VS Code's body classes (PDF export asks for the 'print' palette instead). Flowcharts the visual editor understands get "Edit diagram" beside Zoom (diagram/index.ts).
import { Extension } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { DiagramStyle } from '../../protocol';
import { mermaidPalette } from './mermaidPalette';
import { screenDiagramTheme, themeFlowFamilies } from './mermaidTheme';
import { previewBlock } from './previewBlock';
import { styleForRender } from '../diagram/shapes/style';
import { fixGroupContrast } from '../diagram/shapes/groupContrast';
import { editorialDiagram, editorialSource, recordEditorialNodeBoxes, refineEditorialDiagram } from './mermaidEditorial';
import { drawEditorialFlowchart } from './flowRender';
import { mermaidConfig, type Palette } from '../diagram/shapes/families';
import { inDiagramTab, superByDefault } from '../diagram/superEdit';
import { post } from '../bridge';
import { OPEN_EVENT, canEditVisually, diagramTheme, openDiagramEditor } from '../diagram/index';
import { bindEdges, edgeKeyOf } from '../diagram/canvas/edges';
import { DiagramGeometry } from '../diagram/canvas/geometry';
import { nodeElements, svgSize } from '../diagram/canvas/view';
import { readLayout, withoutLayout } from '../diagram/model/layout';
import { parseFlowchartCached } from '../diagram/model/parse';
import type { RenderResult } from '../diagram/index';

interface Mermaid {
  initialize(config: Record<string, unknown>): void;
  detectType(source: string): string;
  render(id: string, text: string): Promise<{ svg: string }>;
}
declare global { interface Window { __mdMermaid?: Mermaid } }

const isMermaid = (n: PMNode) => String(n.attrs.language ?? '').trim().toLowerCase() === 'mermaid';

// Only valid while webview.js itself is executing, so read it at load time.
const NONCE = (document.currentScript as HTMLScriptElement | null)?.nonce || document.querySelector<HTMLScriptElement>('script[nonce]')?.nonce || '';

let loading: Promise<Mermaid> | undefined;
let theme = '';

function load(): Promise<Mermaid> {
  return (loading ??= new Promise<Mermaid>((resolve, reject) => {
    const url = document.getElementById('editor')?.dataset.mermaid || document.body.dataset.mermaid;
    if (!url) return reject(new Error('Mermaid renderer is not available.'));
    const s = document.createElement('script');
    if (NONCE) s.nonce = NONCE;
    s.src = url;
    s.onload = () => (window.__mdMermaid ? resolve(window.__mdMermaid) : reject(new Error('Mermaid renderer failed to load.')));
    s.onerror = () => reject(new Error('Mermaid renderer failed to load.'));
    document.head.append(s);
  }).then(async (m) => { await document.fonts?.ready; return m; }));
}

/** VS Code high-contrast themes expose their colours as CSS variables; mermaid's `base` theme needs concrete values. */
function hcVariables(): Record<string, string> {
  const cs = getComputedStyle(document.body);
  const v = (name: string, fb: string) => cs.getPropertyValue(name).trim() || fb;
  const light = document.body.classList.contains('vscode-high-contrast-light');
  const bg = v('--vscode-editor-background', light ? '#ffffff' : '#000000');
  const fg = v('--vscode-editor-foreground', light ? '#000000' : '#ffffff');
  const line = v('--vscode-contrastBorder', light ? '#0f4a85' : '#6fc3df');
  const accent = v('--vscode-textLink-foreground', line);
  return {
    darkMode: String(!light), background: bg, primaryColor: bg, primaryTextColor: fg, primaryBorderColor: line,
    secondaryColor: bg, secondaryTextColor: fg, secondaryBorderColor: line, tertiaryColor: bg, tertiaryTextColor: fg, tertiaryBorderColor: line,
    lineColor: fg, textColor: fg, mainBkg: bg, nodeBorder: line, clusterBkg: bg, clusterBorder: line, edgeLabelBackground: bg,
    actorBkg: bg, actorBorder: line, actorTextColor: fg, signalColor: fg, signalTextColor: fg, labelTextColor: fg,
    noteBkgColor: bg, noteTextColor: fg, noteBorderColor: accent,
  };
}

function appearance(palette?: Palette) {
  const editorial = document.body.dataset.mermaidTheme === 'editorial';
  const pageScheme = getComputedStyle(document.body).colorScheme;
  const current = editorial && pageScheme.includes('dark')
    && (!pageScheme.includes('light') || matchMedia('(prefers-color-scheme: dark)').matches) ? 'dark' : diagramTheme();
  const scheme = palette ?? current;
  const variables = scheme === 'high-contrast' ? hcVariables() : undefined;
  const dark = scheme === 'dark' || variables?.darkMode === 'true';
  const style: DiagramStyle = variables || scheme === 'print' || !document.body.classList.contains('md-diagram-blueprint') ? 'report' : 'blueprint';
  const base = variables ? { theme: 'base', look: 'classic', themeVariables: variables }
    : { ...mermaidConfig(scheme === 'high-contrast' ? 'light' : scheme, style),
      ...(editorial && scheme !== 'print' ? editorialDiagram(dark) : {}) };
  const live = scheme === current && (style === 'report' || !!variables) && (!editorial || !!variables);
  const colors = mermaidPalette(scheme === 'high-contrast' ? (dark ? 'dark' : 'light') : scheme, live,
    base.themeVariables as Record<string, unknown>, editorial);
  const key = JSON.stringify([scheme, style, editorial, colors]);
  return { scheme, variables, style, key, editorial, colors, dark, base };
}

/** Only the render queue may reconfigure the shared Mermaid instance. */
function configure(m: Mermaid, { scheme, key, colors, dark, base }: ReturnType<typeof appearance>, source: string) {
  // ELK cannot lay out Mermaid's nested mindmap nodes. Use its bundled Dagre
  // renderer for that grammar and restore the active preset on the next diagram.
  const mindmap = m.detectType(source) === 'mindmap';
  const configKey = mindmap ? key + ':mindmap' : key;
  if (configKey === theme) return;
  m.initialize({
    startOnLoad: false,
    ...(scheme === 'print' ? { ...base, fontFamily: colors.font } : screenDiagramTheme(base, colors, dark)),
    ...(mindmap ? { layout: 'dagre' } : {}),
    // Let SVG state nodes measure their full labels before graph layout.
    state: { wrappingWidth: Number.POSITIVE_INFINITY },
    // Fixed keys last, so no theme config can loosen them.
    securityLevel: 'strict',
    htmlLabels: false,
    maxTextSize: 50000,
    ...(document.body.classList.contains('md-embedded') ? {
      secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges', 'htmlLabels', 'themeCSS'],
    } : {}),
    suppressErrorRendering: true,
  });
  theme = configKey;
}

// Each SVG can be mounted in a viewer whose palette differs from the surrounding page.
const withBackground = (svg: string, background: string) => svg.replace('<svg ', `<svg data-md-background="${background}" `);

let ids = 0;
// Mermaid's config is global, so renders run one at a time: a print render can never lend its palette to a preview.
let queue: Promise<unknown> = Promise.resolve();
// Rendered SVG by palette + exact text: a diagram drawn once is never laid out again (theme flips back, the Zoom colour
// preview, reopening, identical blocks). Mermaid scopes styles and markers by the render id, so a hit gets a fresh id.
const CACHE_MAX = 32;
const cache = new Map<string, { id: string; svg: string }>();
const reId = (svg: string, from: string, to: string) => svg.replace(new RegExp(`${from}(?!\\d)`, 'g'), to);

/** Start loading the Mermaid bundle now (a diagram tab knows it will need it before the first update arrives). */
export function preloadMermaid() { load().catch(() => { /* reported by the first render */ }); }

/** The one mermaid render path (preview, visual editor, PDF export): themed config, render-time symbol styling.
 *  `palette` overrides the VS Code theme (export passes 'print'). */
export function renderMermaid(src: string, palette?: Palette): Promise<RenderResult> {
  const run = queue.then(() => renderNow(src, palette));
  queue = run.catch(() => undefined);
  return run;
}

async function renderNow(src: string, palette?: Palette): Promise<RenderResult> {
  if (!src.trim()) return { error: 'Empty diagram.' };
  const config = appearance(palette);
  const id = `md-mermaid-${++ids}`;
  if (config.editorial && config.scheme !== 'print' && !config.variables) {
    // An editorial host draws the flowcharts of the Guide's subset itself: the published image's geometry, no Mermaid layout (flowRender.ts).
    const drawn = drawEditorialFlowchart(src, id, config.scheme === 'dark');
    if (drawn) return { svg: withBackground(drawn, config.colors.paper) };
  }
  let m: Mermaid;
  try { m = await load(); } catch (e) { return { error: e instanceof Error ? e.message : String(e) }; }
  let text = config.editorial && config.scheme !== 'print' && !config.variables ? editorialSource(src) : styleForRender(src, config.scheme, config.style);
  if (!config.editorial && config.style === 'report' && (config.scheme === 'dark' || config.scheme === 'light')) {
    text = themeFlowFamilies(text, src, config.colors);
  }
  const bg = config.colors.paper;
  const key = `${config.key}\u0000${text}`;
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return { svg: reId(hit.svg, hit.id, id) }; }
  try {
    configure(m, config, src);
    const rendered = await m.render(id, text);
    const fixed = /^\s*(?:flowchart|graph)\b/m.test(src) ? fixGroupContrast(rendered.svg, bg) : rendered.svg;
    const svg = withBackground(fixed, bg);
    cache.set(key, { id, svg });
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
    return { svg };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  } finally {
    document.getElementById(`d${id}`)?.remove(); // mermaid's scratch container, left behind on errors
  }
}

/** The frame stays fixed when adjusted artwork still fits its viewport. */
function keepFrame(svg: SVGSVGElement, previous: SVGSVGElement): boolean {
  const frame = previous.viewBox.baseVal;
  const bounds = svg.getBBox();
  if (frame.width <= 0 || frame.height <= 0 || bounds.width <= 0 || bounds.height <= 0) return false;
  const pad = 2;
  if (bounds.x - pad < frame.x || bounds.y - pad < frame.y ||
      bounds.x + bounds.width + pad > frame.x + frame.width ||
      bounds.y + bounds.height + pad > frame.y + frame.height) return false;
  svg.setAttribute('viewBox', `${frame.x} ${frame.y} ${frame.width} ${frame.height}`);
  return true;
}

type PreviousArtwork = { svg: SVGSVGElement; text: string };

function sizePreview(el: HTMLElement, source: string, previous?: PreviousArtwork) {
  const svg = el.querySelector('svg');
  const natural = svg && svgSize(svg);
  if (!svg || !natural) return;
  svg.style.removeProperty('width');
  svg.style.removeProperty('height');
  svg.style.removeProperty('max-width');
  svg.setAttribute('width', String(natural.width));
  svg.setAttribute('height', String(natural.height));
  if (svg.hasAttribute('data-md-editorial')) return; // the editorial drawing is the layout: hand-placed positions (md-diagram-layout-v1) do not apply

  const layout = readLayout(source);
  if (!layout.nodes.size && !layout.bends.size) return;
  const parsed = parseFlowchartCached(source);
  if (!parsed.ok || !svg.getScreenCTM) return;
  const graph = parsed.graph;

  // Measure the preview artwork in a live layout even if the block is currently showing its editor.
  el.style.cssText = 'position:fixed;inset:0 auto auto 0;visibility:hidden;pointer-events:none';
  document.body.append(el);
  try {
    const paths = bindEdges(svg, (id) => edgeKeyOf(id, graph), false);
    const geometry = new DiagramGeometry(svg, graph, nodeElements(svg), paths, false);
    geometry.draw(layout);
    const layoutOnly = previous && withoutLayout(previous.text) === withoutLayout(source);
    if (!layoutOnly || !keepFrame(svg, previous.svg)) geometry.resizeBounds(layout);
    const size = svgSize(svg);
    if (size) {
      svg.setAttribute('width', String(size.width));
      svg.setAttribute('height', String(size.height));
    }
  } finally {
    el.remove();
  }
}

async function render(el: HTMLElement, node: PMNode, previous?: PreviousArtwork): Promise<string | null> {
  const r = await renderMermaid(node.textContent);
  if (r.error !== undefined) return r.error;
  el.innerHTML = r.svg; // trusted renderer output: DOMPurify-sanitised by mermaid (securityLevel 'strict')
  sizePreview(el, node.textContent, previous);
  return null;
}

/** A rename shows at once: when only step labels changed, their text in the current drawing is replaced right away; the
 *  exact re-layout (sizes, routes) follows with the next render. Anything structural just waits for that render. */
function patchLabels(artwork: HTMLElement, before: string, after: string) {
  const a = parseFlowchartCached(before), b = parseFlowchartCached(after);
  if (!a.ok || !b.ok || a.graph.nodes.length !== b.graph.nodes.length || a.graph.edges.length !== b.graph.edges.length) return;
  const svg = artwork.querySelector('svg');
  if (!svg) return;
  const els = nodeElements(svg);
  for (const n of b.graph.nodes) {
    const old = a.graph.nodes.find((x) => x.id === n.id);
    if (!old || old.shape !== n.shape) return; // structural: wait for the render
    if (old.label === n.label) continue;
    const text = els.get(n.id)?.querySelector('text');
    const outer = text?.querySelector('tspan');
    if (!text || !outer) continue;
    for (const extra of [...text.querySelectorAll(':scope > tspan')].slice(1)) extra.remove();
    outer.removeAttribute('textLength'); // the editorial drawing pins each line to its width; the next render pins the new one
    outer.textContent = n.label.replace(/<br\s*\/?>/gi, ' ');
  }
}

/** Export the preview with the same theme, layout overrides and sizing as the editor. `phone` draws the narrow phone image
 *  (editorial theme only) and resolves null for a chart that has no phone form. */
export async function renderMermaidSvg(source: string, palette: Palette, phone = false): Promise<string | null> {
  const editorial = document.body.dataset.mermaidTheme === 'editorial';
  const drawn = editorial ? drawEditorialFlowchart(source, `md-mermaid-${++ids}`, palette === 'dark', phone) : null;
  if (drawn) {
    const el = document.createElement('div');
    el.innerHTML = withBackground(drawn, appearance(palette).colors.paper); // our own drawing: every text and attribute is escaped by flowSvg()
    const svg = el.querySelector('svg')!;
    recordEditorialNodeBoxes(el, svg, source);
    return new XMLSerializer().serializeToString(svg);
  }
  const r = await renderMermaid(source, palette);
  if (r.error !== undefined || !r.svg) throw new Error(r.error ?? 'Could not render Mermaid.');
  const el = document.createElement('div');
  el.innerHTML = r.svg;
  sizePreview(el, source);
  const svg = el.querySelector('svg');
  if (!svg) throw new Error('Mermaid did not return an SVG.');
  if (editorial) {
    if (!refineEditorialDiagram(el, svg, source, palette === 'dark', phone) && phone) return null;
    recordEditorialNodeBoxes(el, svg, source);
  } else if (phone) return null;
  return new XMLSerializer().serializeToString(svg);
}

const block = previewBlock({
  name: 'mermaid',
  type: 'codeBlock',
  matches: isMermaid,
  render,
  source: (pre, code) => { pre.setAttribute('data-lang', 'mermaid'); code.className = 'language-mermaid'; },
  debounce: 120, // updates now come from the host (the page has no in-block source typing); just coalesce bursts
  patch: patchLabels,
  showSource: (pos) => window.dispatchEvent(new CustomEvent('md-source-at', { detail: pos })), // sync.ts: document source beside
  renderAs: async (node, palette) => {
    try {
      const el = document.createElement('div');
      el.innerHTML = (await renderMermaidSvg(node.textContent, palette)) ?? '';
      return el.querySelector('svg');
    } catch { return null; }
  },
  visual: {
    redirect: (node, doc, pos, force) => {
      if (document.body.classList.contains('md-embedded') || inDiagramTab() || (!force && !superByDefault())) return false;
      let index = 0;
      doc.nodesBetween(0, pos, (n, p) => { if (p < pos && isMermaid(n) && n.type.name === 'codeBlock') index++; });
      window.dispatchEvent(new Event('md-flush')); // pending page edits reach the host before it looks for the block
      post({ type: 'openDiagramTab', index, text: node.textContent });
      return true;
    },
    label: 'Edit diagram',
    available: (n) => canEditVisually(n.textContent),
    open: (text, ctl, viewport, select) => openDiagramEditor(text, ctl, viewport, select),
    event: OPEN_EVENT,
  },
});

let observer: MutationObserver | undefined;
export const MermaidView = Extension.create({
  name: 'mermaidView',
  addProseMirrorPlugins() { return [block.plugin]; },
  onCreate() {
    let last = appearance().key;
    observer ??= new MutationObserver(() => {
      const next = appearance().key;
      if (next === last) return;
      last = next;
      block.refresh();
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ['class', 'style', 'data-vscode-theme-id', 'data-mermaid-theme'] });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  },
  onDestroy() { observer?.disconnect(); observer = undefined; },
});
