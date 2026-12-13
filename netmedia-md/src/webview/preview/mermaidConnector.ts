// Restore the same D3 connector curves for editing cached SVGs before the lazy Mermaid bundle loads.
import * as shapes from 'd3-shape';
import type { Curve } from '../diagram/model/types';

const curves = {
  linear: shapes.curveLinear, basis: shapes.curveBasis, cardinal: shapes.curveCardinal,
  catmullRom: shapes.curveCatmullRom, natural: shapes.curveNatural,
  bumpX: shapes.curveBumpX, bumpY: shapes.curveBumpY, monotoneX: shapes.curveMonotoneX,
  monotoneY: shapes.curveMonotoneY, step: shapes.curveStep, stepBefore: shapes.curveStepBefore,
  stepAfter: shapes.curveStepAfter,
} satisfies Record<Curve, shapes.CurveFactory>;

export function enableCachedConnectors() {
  window.__mdMermaidConnector ??= (points, curve) => shapes.line<(typeof points)[number]>()
    .x(p => p.x).y(p => p.y).curve(curves[curve] ?? curves.linear)(points);
}
