import { nodeElements } from "../diagram/canvas/view";
import { linkedNodeIds } from './flowInput';
import { layoutLaneChart } from './mermaidEditorialLanes';

// The warm paper and graphite palette for hosts that opt into editorial diagrams (DESIGN.md tokens, light and dark).
export function editorialDiagram(dark: boolean): Record<string, unknown> {
  const page = dark ? '#17181b' : '#ffffff';
  const node = dark ? '#25282d' : '#ffffff'; // --panel
  const end = dark ? '#2e3238' : '#f4f1e8'; // --panel-hi
  const ink = dark ? '#f2f2f3' : '#333333';
  const muted = dark ? '#a6abb3' : '#666666'; // ink-3 / ink-d-3: edges and edge labels
  const border = dark ? '#3c424b' : '#d9d9d9';
  const boxLine = dark ? '#858b94' : '#8a8a8a'; // ink-4 / line-d-strong: node outlines
  const accentText = dark ? '#ff747c' : '#c92030';
  const accentRgb = dark ? '255,116,124' : '219,54,63';
  const canvas = dark ? '#1d1f23' : '#fcfaf7'; // bg-soft: the surface the image sits on

  return {
    theme: 'base',
    look: 'classic',
    themeVariables: {
      darkMode: dark, background: page, primaryColor: node, primaryTextColor: ink, primaryBorderColor: boxLine,
      lineColor: muted, textColor: ink, edgeLabelBackground: canvas, fontSize: '14px',
      actorBkg: node, actorBorder: border, actorTextColor: ink, signalColor: muted, signalTextColor: ink,
    },
    themeCSS: `
      .node > rect, .node rect.label-container { rx: 14px; ry: 14px; }
      .node .label-container { stroke-width: 1.5px; stroke-linejoin: round; }
      .node text, .node tspan { font-size: 14px; }
      .node.ask .label-container { fill: rgba(${accentRgb},.09); stroke: ${accentText}; }
      .node.ask text, .node.ask tspan { fill: ${accentText}; font-weight: 700; }
      .node.outcome .label-container { fill: ${end}; stroke: none; }
      .node.outcome text, .node.outcome tspan { font-weight: 600; }
      .node.exit .label-container { fill: none; stroke-dasharray: 5 4; }
      .node.linked text, .node.linked tspan { text-decoration: underline; text-underline-offset: 3px; text-decoration-thickness: 1px; text-decoration-skip-ink: none; }
      .link-icon circle, .link-icon path { fill: none; stroke: ${accentText}; stroke-width: 1.25px; stroke-linecap: round; stroke-linejoin: round; }
      .edgeLabel text, .edgeLabel tspan { fill: ${muted}; font-size: 13px; }
      .edgeLabel rect.background { opacity: 1; fill: ${canvas}; stroke: none; }
      .edgePaths .path, .flowchart-link { stroke-width: 1.5px; fill: none; }
      .marker.flowchart-v2 .arrowMarkerPath { fill: ${muted}; stroke: none; }
    `,
    flowchart: { curve: 'basis', nodeSpacing: 32, rankSpacing: 48, padding: 20, wrappingWidth: 240 },
  };
}

/** Mermaid measures a label before our classes apply, so bold classes would be laid out in regular text widths:
 *  the render input (never the Markdown) gets the weight as a class style, which Mermaid measures with. */
export function editorialSource(src: string): string {
  return /^\s*(?:flowchart|graph)\b/m.test(src)
    ? src.replace(/\s+$/, '') + '\n  classDef ask font-weight:700\n  classDef outcome font-weight:600\n'
    : src;
}

/** Finish the drawing the way the editorial design reads: sized to the text, balanced labels, link icons, centred exits;
 *  a two-lane step chart gets its own lane layout. `dark` only picks the lane palette. `phone` draws the narrow phone image;
 *  false means the chart has no phone form (Mermaid's own drawing stays). */
export function refineEditorialDiagram(host: HTMLDivElement, svg: SVGSVGElement, source: string, dark = false, phone = false): boolean {
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;visibility:hidden;pointer-events:none';
  document.body.append(host);
  try {
    return layoutLaneChart(svg, source, dark, phone);
  } finally {
    host.remove();
  }
}

/** The outline of a linked node in 1/10000 of its size, so the page's focus ring can follow it:
 *  "hex:<slant>" for a hexagon, "dia" for a diamond, "rect:<rx>:<ry>" for rounded corners. Nothing for a sharp rectangle. */
function shapeOutline(shape: SVGGraphicsElement): string {
  if (shape instanceof SVGPolygonElement && shape.points.length === 4) return 'dia';
  if (shape instanceof SVGPolygonElement && shape.points.length === 6) {
    const xs = [...shape.points].map((p) => p.x), width = Math.max(...xs) - Math.min(...xs);
    return width > 0 ? 'hex:' + Math.round(((shape.points[0].x - Math.min(...xs)) / width) * 10000) : '';
  }
  const w = Number(shape.getAttribute('width')), h = Number(shape.getAttribute('height'));
  const rx = Number(shape.getAttribute('rx')), ry = Number(shape.getAttribute('ry') ?? shape.getAttribute('rx'));
  return shape instanceof SVGRectElement && w > 0 && h > 0 && rx > 0
    ? 'rect:' + Math.round(Math.min(5000, (rx / w) * 10000)) + ':' + Math.round(Math.min(5000, (ry / h) * 10000)) : '';
}

/** Export normalized hit areas with the image so HTML anchors follow the laid-out nodes after a save. */
export function recordEditorialNodeBoxes(host: HTMLDivElement, svg: SVGSVGElement, source: string): void {
  const linked = linkedNodeIds(source);
  if (!linked.size) return;
  const boxes = Object.create(null) as Record<string, [number, number, number, number, string] | [number, number, number, number, string, string]>;
  host.style.cssText = 'position:fixed;inset:0 auto auto 0;visibility:hidden;pointer-events:none';
  document.body.append(host);
  try {
    const frame = svg.getBoundingClientRect();
    if (!frame.width || !frame.height) return;
    const percent = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 10000);
    for (const [id, node] of nodeElements(svg)) {
      if (!linked.has(id)) continue;
      const shape = node.querySelector<SVGGraphicsElement>('rect,polygon,path,circle,ellipse') ?? node;
      const box = shape.getBoundingClientRect();
      const left = percent((box.left - frame.left) / frame.width);
      const top = percent((box.top - frame.top) / frame.height);
      const width = percent((box.right - frame.left) / frame.width) - left;
      const height = percent((box.bottom - frame.top) / frame.height) - top;
      const label = [...node.querySelectorAll('tspan:not(:has(tspan))')].map((line) => line.textContent?.trim() ?? '')
        .filter(Boolean).join(' ') || node.querySelector('text')?.textContent?.trim() || id;
      const outline = shapeOutline(shape);
      if (width > 0 && height > 0) boxes[id] = outline ? [left, top, width, height, label.slice(0, 120), outline] : [left, top, width, height, label.slice(0, 120)];
    }
  } finally {
    host.remove();
  }
  if (Object.keys(boxes).length) svg.setAttribute('data-guide-node-boxes', JSON.stringify(boxes));
}
