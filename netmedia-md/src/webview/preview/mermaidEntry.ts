// Entry for the lazy Mermaid bundle, including the connector path generator.
import mermaid from 'mermaid';
import * as shapes from 'd3-shape';

const curves = {
  linear: shapes.curveLinear, basis: shapes.curveBasis, cardinal: shapes.curveCardinal,
  catmullRom: shapes.curveCatmullRom, natural: shapes.curveNatural,
  bumpX: shapes.curveBumpX, bumpY: shapes.curveBumpY, monotoneX: shapes.curveMonotoneX,
  monotoneY: shapes.curveMonotoneY, step: shapes.curveStep, stepBefore: shapes.curveStepBefore,
  stepAfter: shapes.curveStepAfter,
};

// Register built-in diagram detectors before the first render selects its layout.
mermaid.initialize({ startOnLoad: false, securityLevel: 'strict' });
window.__mdMermaid = mermaid;
window.__mdMermaidConnector = (points, curve) =>
  shapes.line<(typeof points)[number]>().x((p) => p.x).y((p) => p.y).curve(curves[curve] ?? curves.linear)(points);
