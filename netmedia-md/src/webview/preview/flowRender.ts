// The editorial flowchart drawing, one entry for every surface: the Markdown preview, the diagram canvas (both through renderMermaid) and the
// SVG export (renderMermaidSvg) get the Guide's published geometry from the same layout core, so they match the image 1:1 (parity check:
// test/development/diagramParity.mts). Null means the chart is not in the editorial subset and Mermaid draws it as before.
// The chart's `%% md-layout` hand-layout lines apply to the article image (not the phone image), as in the Guide's PHP renderer.
// Depends: flowInput, flowScene, flowSvg, shared/diagramContract · Exports: drawEditorialFlowchart()
import { FLOW_METRICS, readOverrides } from '../../shared/diagramContract';
import { flowInputFromSource } from './flowInput';
import { layoutFlowchart } from './flowScene';
import { flowSvg } from './flowSvg';

/** `id` scopes the SVG's stylesheet; `phone` draws the narrow phone image (a fork inside 300 px). */
export function drawEditorialFlowchart(source: string, id: string, dark: boolean, phone = false): string | null {
  const input = flowInputFromSource(source);
  if (typeof input === 'string') return null;
  const scene = layoutFlowchart(input, FLOW_METRICS[phone ? 'phone' : 'article'], phone ? undefined : readOverrides(source)); // the fence's `%% md-layout` lines
  return typeof scene === 'string' ? null : flowSvg(scene, { id, dark });
}
