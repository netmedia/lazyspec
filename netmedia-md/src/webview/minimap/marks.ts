// Minimap structure marks and diagram sketches as shapes in minimap px. Pure; paint.ts draws them.
import type { Mark, MiniScale, Run, Tone } from './geometry';

export type ShapeColour = Tone | 'text' | 'heading' | 'code' | 'quote' | 'table' | 'raw' | 'box' | 'check';
export interface Shape {
  x: number; y: number; w: number; h: number;
  style: 'fill' | 'stroke' | 'dash' | 'tri';
  colour: ShapeColour; alpha: number;
  /** Drawn before the text (bands); the rest is drawn over it. */
  under?: boolean;
}

const HAIR = 0.5;

export function markShapes(m: Mark, s: MiniScale): Shape[] {
  const x = s.inset + m.left * s.x, y = m.top * s.y;
  const w = Math.max(HAIR, m.width * s.x), h = Math.max(HAIR, m.height * s.y);
  const cx = x + w / 2, cy = y + h / 2;
  const centred = (bw: number, bh = bw) => ({ x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh });
  const band = (colour: ShapeColour, alpha = 0.18): Shape => ({ x, y, w, h, style: 'fill', colour, alpha, under: true });
  switch (m.kind) {
    case 'heading': return [{ x, y: y + h - HAIR, w, h: HAIR, style: 'fill', colour: 'heading', alpha: 0.55 }];
    case 'list': return [{ ...band('text', 0.15), w: Math.max(HAIR, w * 0.18) }];
    case 'toc': return [band('heading'), { x, y, w: 1, h, style: 'fill', colour: 'heading', alpha: 0.75 }];
    case 'quote': return [{ x, y, w: 1, h, style: 'fill', colour: 'quote', alpha: 0.9 }];
    case 'callout': {
      const tone = m.tone ?? 'note';
      return [band(tone, 0.14), { x, y, w: 1, h, style: 'fill', colour: tone, alpha: 1 }];
    }
    case 'table': {
      const out: Shape[] = [{ x, y, w, h, style: 'stroke', colour: 'table', alpha: 0.55 }];
      if (m.head) out.push({ x, y, w, h: Math.max(HAIR, m.head * s.y), style: 'fill', colour: 'table', alpha: 0.25, under: true });
      for (const c of m.cols ?? []) out.push({ x: s.inset + c * s.x, y, w: HAIR, h, style: 'fill', colour: 'table', alpha: 0.45 });
      for (const r of m.rows ?? []) out.push({ x, y: r * s.y, w, h: HAIR, style: 'fill', colour: 'table', alpha: 0.3 });
      return out;
    }
    case 'hr': return [{ x, y: cy - HAIR / 2, w, h: HAIR, style: 'fill', colour: 'quote', alpha: 0.6 }];
    case 'props': return [band('text', 0.16)];
    case 'raw': case 'footnote': case 'math': case 'html': {
      const colour = m.kind === 'footnote' ? 'table' : m.kind === 'math' ? 'code' : m.kind === 'html' ? 'heading' : 'raw';
      return [band(colour), { x, y, w, h, style: 'dash', colour, alpha: 0.65 }];
    }
    case 'preview': return [band('box', 0.25), { x, y, w, h, style: 'stroke', colour: 'box', alpha: 0.55 }];
    case 'directive': return [band('quote'), { x, y, w: 2, h, style: 'fill', colour: 'quote', alpha: 0.8 }];
    case 'empty': return [{ ...centred(Math.min(4, w), HAIR), style: 'fill', colour: 'quote', alpha: 0.55 }];
    case 'bullet': return [{ ...centred(1.5), style: 'fill', colour: 'text', alpha: 0.85 }];
    case 'number': return [{ ...centred(2.5, 1), style: 'fill', colour: 'text', alpha: 0.85 }];
    case 'task': return [{ ...centred(Math.max(2, Math.min(w, h))), style: 'stroke', colour: 'text', alpha: 0.7 }];
    case 'taskDone': return [{ ...centred(Math.max(2, Math.min(w, h))), style: 'fill', colour: 'check', alpha: 1 }];
    case 'chevron': return [{ ...centred(2, 2.5), style: 'tri', colour: 'text', alpha: 0.85 }];
    case 'pending': {
      const out: Shape[] = [band('box', 0.25), { x, y, w, h, style: 'dash', colour: 'raw', alpha: 0.8 }];
      if (w > 10 && h > 8) out.push({ ...centred(6, 4.5), style: 'stroke', colour: 'raw', alpha: 0.8 });
      return out;
    }
  }
}

/** A connected pair of nodes for a pending or unreadably small drawing. */
export function diagramSketch({ x, y, w, h }: Run): Shape[] {
  const width = Math.min(24, w);
  const height = Math.min(12, h);
  const left = x + (w - width) / 2;
  const cy = y + h / 2;
  const node = Math.min(5, width / 3);
  const nodeHeight = Math.min(5, height);
  const fill = (x: number, y: number, w: number, h: number): Shape => ({ x, y, w, h, style: 'fill', colour: 'heading', alpha: 0.95 });
  return [
    { ...fill(left + node, cy - HAIR / 2, width - 2 * node, Math.min(HAIR, height)), alpha: 0.75 },
    fill(left, cy - nodeHeight / 2, node, nodeHeight),
    fill(left + width - node, cy - nodeHeight / 2, node, nodeHeight),
  ];
}
