// Drag and drop of a connector style (the Lines panel of the top bar) onto the canvas, magnetic:
//   over or near a connector (within MAGNET px of its line) → that connector is highlighted and restyled on drop;
//   between two neighbouring steps → a dashed preview line joins them and the drop connects them in that style
//   (or restyles their connector when they are already linked).
// Geometry is read once per drag (connector samples and step boxes in client pixels) and reused on every dragover.
// Only drags carrying LINE_MIME are accepted; anything else is left to the shape drop (canvas/drop.ts) and the browser.
import { edgeAt } from './edges';
import { nodeElements } from './view';

/** DataTransfer type a Lines item carries; the value is the Mermaid operator (`-->`, `-.->`, `==>` …). */
export const LINE_MIME = 'application/x-md-diagram-line';

const MAGNET = 28;
const NS = 'http://www.w3.org/2000/svg';

export interface LineDropActions {
  known(key: string): boolean;
  apply(key: string, op: string): void;
  /** Connect step `from` to step `to` with `op` (restyle when they are already linked). */
  connect(from: string, to: string, op: string): void;
}

type Pt = { x: number; y: number };
type Box = { id: string; c: Pt; r: DOMRect };
type Target = { kind: 'edge'; key: string } | { kind: 'pair'; from: Box; to: Box };

const carries = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes(LINE_MIME);
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Distance from p to segment ab and where along it (0…1) the closest point is. */
function toSegment(p: Pt, a: Pt, b: Pt): { d: number; t: number } {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len));
  return { d: dist(p, { x: a.x + t * dx, y: a.y + t * dy }), t };
}

/** Where the line from the box centre towards `to` leaves the box. */
function edgePoint(b: Box, to: Pt): Pt {
  const dx = to.x - b.c.x, dy = to.y - b.c.y;
  const sx = dx ? (b.r.width / 2) / Math.abs(dx) : Infinity, sy = dy ? (b.r.height / 2) / Math.abs(dy) : Infinity;
  const s = Math.min(sx, sy, 1);
  return { x: b.c.x + dx * s, y: b.c.y + dy * s };
}

/** Pure choice of a target for a pointer at p, given connector samples and step boxes (exported for tests). */
export function magnetTarget(p: Pt, samples: ReadonlyMap<string, Pt[]>, boxes: readonly Box[], direct: string | null): Target | null {
  if (direct) return { kind: 'edge', key: direct };
  let best: { key: string; d: number } | null = null;
  for (const [key, pts] of samples) for (const q of pts) { const d = dist(p, q); if (d <= MAGNET && (!best || d < best.d)) best = { key, d }; }
  if (best) return { kind: 'edge', key: best.key };
  if (boxes.some((b) => p.x >= b.r.left && p.x <= b.r.right && p.y >= b.r.top && p.y <= b.r.bottom)) return null; // over a step
  const near = [...boxes].sort((a, b) => dist(p, a.c) - dist(p, b.c)).slice(0, 6);
  let pair: { from: Box; to: Box; score: number } | null = null;
  for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
    const a = near[i], b = near[j];
    const { d, t } = toSegment(p, a.c, b.c);
    const span = dist(a.c, b.c);
    if (t < 0.12 || t > 0.88 || span > 520 || d > Math.max(36, span * 0.22)) continue;
    const score = d + span * 0.15;
    if (!pair || score < pair.score) {
      const forward = Math.abs(b.c.x - a.c.x) > Math.abs(b.c.y - a.c.y) ? a.c.x <= b.c.x : a.c.y <= b.c.y;
      pair = forward ? { from: a, to: b, score } : { from: b, to: a, score };
    }
  }
  return pair ? { kind: 'pair', from: pair.from, to: pair.to } : null;
}

export function wireLineDrop(canvas: HTMLElement, a: LineDropActions, signal: AbortSignal) {
  let geo: { samples: Map<string, Pt[]>; boxes: Box[] } | null = null;
  let ghost: SVGSVGElement | null = null;
  let hot: string | null = null;

  const measure = () => {
    const samples = new Map<string, Pt[]>();
    for (const path of canvas.querySelectorAll<SVGPathElement>('path[data-md-edge]:not(.md-dg-hit)')) {
      const key = path.getAttribute('data-md-edge')!;
      const m = path.getScreenCTM();
      if (!m || !a.known(key) || typeof path.getTotalLength !== 'function') continue;
      const len = path.getTotalLength();
      const step = Math.max(2, 6 / Math.max(0.05, Math.hypot(m.a, m.b))); // ~6 screen px between samples
      const pts: Pt[] = [];
      for (let l = 0; l <= len; l += step) { const at = path.getPointAtLength(l); const q = new DOMPoint(at.x, at.y).matrixTransform(m); pts.push({ x: q.x, y: q.y }); }
      samples.set(key, pts);
    }
    const boxes: Box[] = [];
    for (const [id, el] of nodeElements(canvas)) {
      const r = el.getBoundingClientRect();
      if (r.width && r.height) boxes.push({ id, r, c: { x: r.left + r.width / 2, y: r.top + r.height / 2 } });
    }
    return { samples, boxes };
  };
  const mark = (key: string | null) => {
    if (key === hot) return;
    for (const el of canvas.querySelectorAll('.md-dg-line-drop')) el.classList.remove('md-dg-line-drop');
    hot = key;
    if (key) for (const el of canvas.querySelectorAll(`[data-md-edge="${CSS.escape(key)}"]`)) el.classList.add('md-dg-line-drop');
  };
  const preview = (t: Target | null) => {
    mark(t?.kind === 'edge' ? t.key : null);
    if (t?.kind !== 'pair') { ghost?.remove(); ghost = null; return; }
    const p1 = edgePoint(t.from, t.to.c), p2 = edgePoint(t.to, t.from.c);
    if (!ghost) {
      ghost = document.createElementNS(NS, 'svg');
      ghost.setAttribute('class', 'md-dg-ghost-line');
      ghost.setAttribute('aria-hidden', 'true');
      ghost.innerHTML = '<defs><marker id="md-dg-ghost-head" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="8" markerHeight="8" markerUnits="userSpaceOnUse" orient="auto"><path d="M0 1 L10 5 L0 9 Z"/></marker></defs><line marker-end="url(#md-dg-ghost-head)"/>'; // static markup, no document content
      document.body.append(ghost);
    }
    const line = ghost.querySelector('line')!;
    line.setAttribute('x1', String(p1.x)); line.setAttribute('y1', String(p1.y));
    line.setAttribute('x2', String(p2.x)); line.setAttribute('y2', String(p2.y));
  };
  const clear = () => { preview(null); geo = null; };
  const target = (e: DragEvent): Target | null => {
    geo ??= measure();
    const key = edgeAt(e.target);
    return magnetTarget({ x: e.clientX, y: e.clientY }, geo.samples, geo.boxes, key && a.known(key) ? key : null);
  };

  canvas.addEventListener('dragover', (e) => {
    if (!carries(e)) return;
    const t = target(e);
    preview(t);
    if (!t) return; // nothing to connect here: no drop
    e.preventDefault();
    e.stopPropagation();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }, { signal });
  canvas.addEventListener('dragleave', (e) => { if (carries(e) && !canvas.contains(e.relatedTarget as Node | null)) clear(); }, { signal });
  canvas.addEventListener('drop', (e) => {
    if (!carries(e)) return;
    const t = target(e);
    const op = e.dataTransfer?.getData(LINE_MIME) ?? '';
    clear();
    if (!t || !op) return;
    e.preventDefault();
    e.stopPropagation();
    if (t.kind === 'edge') a.apply(t.key, op);
    else a.connect(t.from.id, t.to.id, op);
  }, { signal });
  window.addEventListener('dragend', clear, { signal });
  signal.addEventListener('abort', clear, { once: true });
}
