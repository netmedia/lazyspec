// src/webview/embeddedDiagrams.ts — save-time previews of the diagram fences of a Markdown document (Mermaid)
// Depends: markdown/markdown.ts, preview/mermaid.ts
// Exports: renderDiagrams, renderDiagramsDetailed, MAX_DIAGRAM_PREVIEWS, DiagramPreview, DiagramError
// Weight: medium (embeddedEntry.ts re-exports it as the embedded editor's renderDiagrams; kept apart so it can be tested without booting the editor)

import { docFromJSON, parse, splitFrontmatter } from './markdown/markdown';
import { renderMermaidSvg } from './preview/mermaid';

/** `lightNarrow` / `darkNarrow` are the phone-width images; a chart without a phone form repeats its article image there. */
export interface DiagramPreview { source: string; light: string; dark: string; lightNarrow: string; darkNarrow: string; lang: 'mermaid' }
export interface DiagramError { source: string; lang: DiagramPreview['lang']; error: string }

/** The Guide accepts at most this many previews per save (guide/runtime/editor/document.php). */
export const MAX_DIAGRAM_PREVIEWS = 16;

/** Save-time previews of every ```mermaid fence: the source (without the trailing line break) with its light and dark SVG, each at article and phone width.
 *  A fence that cannot be drawn (a Mermaid syntax error, a failed render) is skipped and listed in `errors`;
 *  the host then shows it as a code block, and the rest of the page still saves. At most 16 previews, in document order. */
export async function renderDiagramsDetailed(markdown: string): Promise<{ previews: DiagramPreview[]; errors: DiagramError[] }> {
  const found = new Set<string>();
  const document = docFromJSON(parse(splitFrontmatter(markdown).body));
  document.forEach((node) => {
    if (node.type.name !== 'codeBlock') return;
    if (String(node.attrs.language).toLowerCase() !== 'mermaid') return;
    found.add(node.textContent.replace(/[\r\n]+$/, ''));
  });
  const previews: DiagramPreview[] = [];
  const errors: DiagramError[] = [];
  const lang = 'mermaid';
  for (const source of found) {
    if (previews.length >= MAX_DIAGRAM_PREVIEWS) { errors.push({ source, lang, error: 'More than ' + MAX_DIAGRAM_PREVIEWS + ' diagrams on one page: this one has no saved preview.' }); continue; }
    try {
      const light = (await renderMermaidSvg(source, 'light'))!, dark = (await renderMermaidSvg(source, 'dark'))!;
      previews.push({
        source, light, dark, lang,
        lightNarrow: (await renderMermaidSvg(source, 'light', true)) ?? light,
        darkNarrow: (await renderMermaidSvg(source, 'dark', true)) ?? dark,
      });
    } catch (e) {
      errors.push({ source, lang, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { previews, errors };
}

/** The Guide's entry: the previews array only. Failures are logged, not thrown: the caller cannot take an error list (guide-visual-editor.ts
 *  sends the array as diagramPreviews), and a fence without a preview is shown as a code block by the host. */
export async function renderDiagrams(markdown: string): Promise<DiagramPreview[]> {
  const { previews, errors } = await renderDiagramsDetailed(markdown);
  for (const { lang, error } of errors) console.warn('No preview for a ' + lang + ' fence: ' + error);
  return previews;
}
