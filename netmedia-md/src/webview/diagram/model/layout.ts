// The Markdown block owns manual node positions and connector bends. Mermaid ignores this versioned comment.
import { splitLines } from './parse';

export interface Point { x: number; y: number }
export interface DiagramLayout {
  nodes: Map<string, Point>;
  bends: Map<string, Point>;
}

const PREFIX = '%% md-diagram-layout-v1 ';
const noLayout = (): DiagramLayout => ({ nodes: new Map(), bends: new Map() });
export const LAYOUT_LIMIT = 100_000;

function points(value: unknown): Map<string, Point> {
  const result = new Map<string, Point>();
  if (!Array.isArray(value)) return result;
  for (const entry of value) {
    if (!Array.isArray(entry) || entry.length !== 3) continue;
    const [id, x, y] = entry;
    if (typeof id === 'string' && Number.isFinite(x) && Number.isFinite(y) && Math.abs(x) <= LAYOUT_LIMIT && Math.abs(y) <= LAYOUT_LIMIT) {
      result.set(id, { x, y });
    }
  }
  return result;
}

function parseLayoutLine(text: string): DiagramLayout | null {
  const body = text.trimStart();
  if (!body.startsWith(PREFIX)) return null;
  try {
    const data: unknown = JSON.parse(body.slice(PREFIX.length));
    if (data && typeof data === 'object' && 'nodes' in data && 'bends' in data
      && Array.isArray(data.nodes) && Array.isArray(data.bends)) {
      return { nodes: points(data.nodes), bends: points(data.bends) };
    }
  } catch { /* An invalid comment remains plain Mermaid source. */ }
  return null;
}

export function readLayout(text: string): DiagramLayout {
  for (const line of splitLines(text)) {
    const layout = parseLayoutLine(line.body);
    if (layout) return layout;
  }
  return noLayout();
}

/** Compare diagram content separately from the recognized editor layout comment. */
export function withoutLayout(text: string): string {
  return splitLines(text).filter(line => !parseLayoutLine(line.body)).map(line => line.body + line.term).join('');
}

export function writeLayout(text: string, layout: DiagramLayout, header: number, eol: string): string {
  const lines = splitLines(text);
  const encode = (items: Map<string, Point>) => [...items].map(([id, p]) => [
    id, Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10,
  ]);
  const body = PREFIX + JSON.stringify({ nodes: encode(layout.nodes), bends: encode(layout.bends) });
  const filled = layout.nodes.size || layout.bends.size;
  const current = lines.findIndex((line) => parseLayoutLine(line.body));
  if (current >= 0) {
    if (filled) lines[current].body = body;
    else lines.splice(current, 1);
  } else if (filled) {
    if (!lines[header].term) {
      lines[header].term = eol;
      lines.push({ body, term: '' });
    } else {
      lines.splice(header + 1, 0, { body, term: lines[header].term });
    }
  }
  return lines.map((line) => line.body + line.term).join('');
}


/** Translate the selected nodes and their internal bends by one common, bounded delta. */
export function translateLayout(layout: DiagramLayout, nodes: ReadonlySet<string>, bends: ReadonlySet<string>, delta: Point): DiagramLayout {
  const result = { nodes: new Map(layout.nodes), bends: new Map(layout.bends) };
  const targets: { points: Map<string, Point>; id: string; point: Point }[] = [];
  for (const [points, ids] of [[result.nodes, nodes], [result.bends, bends]] as const) {
    for (const id of ids) {
      const point = points.get(id);
      if (point) targets.push({ points, id, point });
    }
  }
  let minX = -Infinity, maxX = Infinity, minY = -Infinity, maxY = Infinity;
  for (const { point } of targets) {
    minX = Math.max(minX, -LAYOUT_LIMIT - point.x);
    maxX = Math.min(maxX, LAYOUT_LIMIT - point.x);
    minY = Math.max(minY, -LAYOUT_LIMIT - point.y);
    maxY = Math.min(maxY, LAYOUT_LIMIT - point.y);
  }
  const x = Math.max(minX, Math.min(maxX, delta.x));
  const y = Math.max(minY, Math.min(maxY, delta.y));
  for (const { points, id, point } of targets) points.set(id, { x: point.x + x, y: point.y + y });
  return result;
}
