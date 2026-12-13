// Read the first useful line of image and Mermaid labels for the hover lens.
import { parseFlowchartCached } from '../diagram/model/parse';

export function firstLabelLine(text: string | null | undefined): string | undefined {
  const label = text?.trim().split(/\r?\n|<br\s*\/?>/i, 1)[0].trim();
  return label || undefined;
}

export function diagramSourceLabel(source: string): string | undefined {
  const title = /^[ \t]*(?:accTitle[ \t]*:|title(?:[ \t]*:|[ \t]+))[ \t]*(\S[^\r\n]*)/im.exec(source);
  if (title) {
    const text = title[1].trim();
    const label = /^[>|][+-]?$/.test(text)
      ? /^\r?\n[ \t]+([^\r\n]+)/.exec(source.slice(title.index + title[0].length))?.[1]
      : text.replace(/^(['"])(.*)\1$/, '$2');
    const first = firstLabelLine(label);
    if (first) return first;
  }
  const parsed = parseFlowchartCached(source);
  return parsed.ok ? firstLabelLine(parsed.graph.nodes[0]?.label) : undefined;
}

const sourceLabels = new WeakMap<Element, { source: string; label?: string }>();

export function diagramLabel(block: Element, source: string, svg: SVGSVGElement | null): string | undefined {
  let cached = sourceLabels.get(block);
  if (cached?.source !== source) {
    cached = { source, label: diagramSourceLabel(source) };
    sourceLabels.set(block, cached);
  }
  return cached.label ?? firstLabelLine(svg?.querySelector('title')?.textContent)
    ?? firstLabelLine(svg?.querySelector('.nodeLabel, .actor > tspan')?.textContent);
}
