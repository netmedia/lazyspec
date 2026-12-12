// Geometry export of a drawn flowchart SVG (the Markdown preview's artwork and the diagram canvas): node outlines, link vertices,
// label boxes, in the SVG's own user units, for the 1:1 parity check against the Guide image (shared/diagramContract.ts).
// Reads the laid-out DOM (getBBox, getScreenCTM), so it runs in a real browser; the function is self-contained (no imports, no
// module state) so a browser test can pass it to page.evaluate(). Link vertices still need corners() from the contract.
// Exports: readSvgGeometry(), RawGeometry

export interface RawGeometry {
  width: number; height: number;
  nodes: { id: string; shape: 'rect' | 'round' | 'diamond' | 'hex' | 'other'; x: number; y: number; w: number; h: number }[];
  edges: { from: string; to: string; points: { x: number; y: number; control?: boolean }[] }[];
  labels: { from: string; to: string; text: string; x: number; y: number; w: number; h: number }[];
}

/** Node ids come from Mermaid's `…-flowchart-<id>-<n>` element ids (or data-id), links from `L_<from>_<to>_<n>`. */
export function readSvgGeometry(svg: SVGSVGElement): RawGeometry {
  const rootInverse = svg.getScreenCTM()!.inverse();
  const toRoot = (el: SVGGraphicsElement) => rootInverse.multiply(el.getScreenCTM()!);
  const map = (m: DOMMatrix, x: number, y: number) => new DOMPoint(x, y).matrixTransform(m);
  const box = (el: SVGGraphicsElement) => {
    const b = el.getBBox(), m = toRoot(el);
    const ps = [map(m, b.x, b.y), map(m, b.x + b.width, b.y), map(m, b.x, b.y + b.height), map(m, b.x + b.width, b.y + b.height)];
    const xs = ps.map((p) => p.x), ys = ps.map((p) => p.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  };
  const nodes: RawGeometry['nodes'] = [];
  for (const el of svg.querySelectorAll<SVGGElement>('g.node')) {
    const id = el.getAttribute('data-id') || /-flowchart-(.+)-\d+$/.exec(el.id)?.[1];
    const outline = el.querySelector<SVGGraphicsElement>('.label-container') ?? el.querySelector<SVGGraphicsElement>('rect, polygon, path');
    if (!id || !outline) continue;
    let shape: RawGeometry['nodes'][number]['shape'] = 'other';
    const b = box(outline);
    if (outline instanceof SVGRectElement) {
      const rx = Number(outline.getAttribute('rx') ?? 0);
      shape = rx >= Number(outline.getAttribute('height') ?? 0) / 2 - 0.5 && rx > 0 ? 'round' : 'rect';
    } else if (outline instanceof SVGPolygonElement) {
      shape = outline.points.length === 4 ? 'diamond' : outline.points.length === 6 ? 'hex' : 'other';
    }
    nodes.push({ id, shape, ...b });
  }
  const ids = new Set(nodes.map((n) => n.id));
  const ends = (dataId: string): [string, string] | null => {
    const pair = /^L_(.+)_\d+$/.exec(dataId)?.[1];
    if (!pair) return null;
    for (let i = pair.indexOf('_'); i >= 0; i = pair.indexOf('_', i + 1)) {
      if (ids.has(pair.slice(0, i)) && ids.has(pair.slice(i + 1))) return [pair.slice(0, i), pair.slice(i + 1)];
    }
    return null;
  };
  const linkId = (el: Element) => el.getAttribute('data-id') || /(?:^|-)(L_.+_\d+)$/.exec(el.id)?.[1] || '';
  const edges: RawGeometry['edges'] = [];
  for (const path of svg.querySelectorAll<SVGPathElement>('.edgePaths path:not(.md-dg-hit), path.flowchart-link')) {
    const pair = ends(linkId(path));
    if (!pair || edges.some((e) => e.from === pair[0] && e.to === pair[1])) continue;
    const m = toRoot(path);
    const points: { x: number; y: number; control?: boolean }[] = [];
    const tokens = (path.getAttribute('d') ?? '').match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/g) ?? [];
    let x = 0, y = 0, cmd = '', i = 0;
    const n = () => Number(tokens[i++]);
    const push = (px: number, py: number, control = false) => { const p = map(m, px, py); points.push({ x: p.x, y: p.y, control }); };
    while (i < tokens.length) {
      if (/[a-zA-Z]/.test(tokens[i])) cmd = tokens[i++];
      const rel = cmd === cmd.toLowerCase();
      const ox = rel ? x : 0, oy = rel ? y : 0;
      switch (cmd.toUpperCase()) {
        case 'M': case 'L': case 'T': x = ox + n(); y = oy + n(); push(x, y); if (cmd === 'M') cmd = 'L'; if (cmd === 'm') cmd = 'l'; break;
        case 'H': x = ox + n(); push(x, y); break;
        case 'V': y = oy + n(); push(x, y); break;
        case 'Q': { const cx = ox + n(), cy = oy + n(); push(cx, cy, true); x = ox + n(); y = oy + n(); push(x, y); break; }
        case 'C': i += 4; x = ox + n(); y = oy + n(); push(x, y); break;
        case 'S': i += 2; x = ox + n(); y = oy + n(); push(x, y); break;
        case 'A': i += 5; x = ox + n(); y = oy + n(); push(x, y); break;
        case 'Z': i = tokens.length; break;
        default: i = tokens.length;
      }
    }
    edges.push({ from: pair[0], to: pair[1], points });
  }
  const labels: RawGeometry['labels'] = [];
  for (const holder of svg.querySelectorAll<SVGGElement>('.edgeLabel')) {
    const tagged = holder.querySelector('[data-id]');
    const pair = tagged && ends(linkId(tagged));
    const text = (holder.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!pair || !text) continue;
    const bg = holder.querySelector<SVGGraphicsElement>('rect.background') ?? holder.querySelector<SVGGraphicsElement>('foreignObject') ?? holder;
    labels.push({ from: pair[0], to: pair[1], text, ...box(bg) });
  }
  const vb = svg.viewBox.baseVal;
  return { width: vb?.width || svg.getBBox().width, height: vb?.height || svg.getBBox().height, nodes, edges, labels };
}
