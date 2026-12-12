// The geometry of a laid-out flowchart scene in the contract's FlowGeometry shape (image px; nodes as outline boxes, links as corners,
// label background boxes), straight from the layout with no DOM. A port of flow-geometry.php; tests and the parity check compare it with the
// Guide's golden geometry, the drawn SVG of the preview and the canvas is read back by flowGeometry.ts.
// Exports: sceneGeometry(), pathCorners()
import { FLOW, corners, type FlowGeometry } from '../../shared/diagramContract';
import { num, type FlowScene } from './flowTypes';

/** Corners of a path the flowchart writer emits (absolute M, H, V, L, Q): start, each bend's corner, end. */
export function pathCorners(d: string): [number, number][] {
  const tokens = d.match(/[MHVLQ]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
  const points: { x: number; y: number }[] = [];
  let x = 0, y = 0, cmd = '';
  for (let i = 0; i < tokens.length;) {
    if (/^[MHVLQ]$/.test(tokens[i])) cmd = tokens[i++];
    if (cmd === 'M' || cmd === 'L') { x = Number(tokens[i]); y = Number(tokens[i + 1]); i += 2; }
    else if (cmd === 'H') x = Number(tokens[i++]);
    else if (cmd === 'V') y = Number(tokens[i++]);
    else if (cmd === 'Q') {
      points.push({ x: Number(tokens[i]), y: Number(tokens[i + 1]) });
      x = Number(tokens[i + 2]); y = Number(tokens[i + 3]); i += 4;
    } else break;
    points.push({ x, y });
  }
  return corners(points);
}

export function sceneGeometry(scene: FlowScene): FlowGeometry {
  const nodes = scene.items.map((i) => ({
    id: i.id, shape: i.diamond ? 'diamond' as const : i.hex ? 'hex' as const : i.round ? 'round' as const : 'rect' as const,
    x: i.cx - i.w / 2, y: i.cy - i.h / 2, w: i.w, h: i.h,
  }));
  const edges = scene.links.map((l) => ({ from: l.from.id, to: l.to.id, points: pathCorners(l.d) }));
  const labels = scene.links.filter((l) => l.label !== null).map((l) => {
    const w = l.labelW + 2 * FLOW.labelPad;
    // the writer rounds the box to the 0.5 px grid; the geometry reports what is drawn
    return { from: l.from.id, to: l.to.id, text: l.label!, x: Number(num(l.lx - w / 2)), y: Number(num(l.ly - FLOW.labelH / 2)), w, h: FLOW.labelH };
  });
  return { width: scene.width, height: scene.height, nodes, edges, labels };
}
