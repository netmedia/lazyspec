// Snapshot semantic content and turn print-palette Mermaid SVGs into portable PNGs.
import type { ExportWarnings } from '../protocol';
import { WORD_MAX_MEDIA, WORD_MAX_PNG, WORD_TAGS, type WordNode } from '../shared/wordExport';
import { diagramPng } from './preview/copyDiagramImage';
import { renderMermaid } from './preview/mermaid';

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function wordNodes(html: string, warnings?: ExportWarnings): Promise<WordNode[]> {
  const root = document.createElement('template');
  root.innerHTML = html;
  let media = 0;
  for (const code of Array.from(root.content.querySelectorAll('pre > code.language-mermaid')).slice(0, 100)) {
    try {
      const result = await renderMermaid(code.textContent ?? '', 'print');
      if (result.error !== undefined || !result.svg) continue;
      const diagram = document.createElement('template');
      diagram.innerHTML = result.svg;
      const svg = diagram.content.querySelector('svg');
      if (!(svg instanceof SVGSVGElement)) continue;
      const png = await diagramPng(svg, '#ffffff');
      if (png.size > WORD_MAX_PNG || media + png.size > WORD_MAX_MEDIA) continue;
      const img = document.createElement('img');
      img.alt = 'Mermaid diagram';
      img.dataset.wordDiagram = (await dataUrl(png)).split(',')[1];
      media += png.size;
      code.parentElement?.replaceWith(img);
      if (media >= WORD_MAX_MEDIA) break;
    } catch { /* Keep the Mermaid source if any step of rendering fails. */ }
  }

  if (warnings) warnings.diagramsAsSource = root.content.querySelectorAll('pre > code.language-mermaid').length;

  const read = (node: Node): WordNode[] => {
    if (node.nodeType === Node.TEXT_NODE) return [{ tag: '#text', text: node.textContent ?? '' }];
    if (!(node instanceof Element)) return [];
    const tag = node.localName;
    if (tag === 'img') return [{
      tag, alt: node.getAttribute('alt') ?? '',
      src: node.getAttribute('data-md-src') ?? undefined,
      png: node.getAttribute('data-word-diagram') ?? undefined,
    }];
    const children = Array.from(node.childNodes).flatMap(read);
    if (!WORD_TAGS.has(tag)) return children;
    return [{ tag, children, ...(tag === 'a' && { href: node.getAttribute('href') ?? '' }),
      ...(tag === 'ol' && { start: Number(node.getAttribute('start') ?? 1) }) }];
  };
  return Array.from(root.content.childNodes).flatMap(read);
}
