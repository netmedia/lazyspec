// Chart-specific hooks in the bundled Mermaid renderer. Vector paints stay in the SVG for Zoom and export.
import type { MermaidPalette } from './mermaidPalette';

function c4Config(p: MermaidPalette): Record<string, unknown> {
  const config: Record<string, unknown> = { boundaryFontFamily: p.font, messageFontFamily: p.font };
  for (const [index, family] of ['person', 'system', 'container', 'component'].entries()) {
    for (const suffix of family === 'person' ? [''] : ['', '_db', '_queue']) {
      for (const external of [false, true]) {
        const type = (external ? 'external_' : '') + family + suffix;
        config[type + 'FontFamily'] = p.font;
        config[type + '_bg_color'] = external ? p.surface : p.fills[index % p.fills.length];
        config[type + '_border_color'] = external ? p.line : p.series[index % p.series.length];
      }
    }
  }
  return config;
}

// Sankey assigns D3's Tableau10 directly to rects and gradient stops. Remap the same source
// paint at both ends of a ribbon so its connection to each node survives in the editor palette.
const tableau10 = ['4e79a7', 'f28e2c', 'e15759', '76b7b2', '59a14f', 'edc949', 'af7aa1', 'ff9da7', '9c755f', 'bab0ab'];
function sankeyPaint(p: MermaidPalette): string {
  return tableau10.map((color, i) => {
    const paint = p.series[i % p.series.length];
    return `
      .nodes > .node > rect[fill="#${color}"] { fill: ${paint}; }
      .links stop[stop-color="#${color}"] { stop-color: ${paint}; }
      .links > .link > path[stroke="#${color}"] { stroke: ${paint}; }`;
  }).join('');
}

export function chartTheme(p: MermaidPalette) {
  const themeVariables: Record<string, unknown> = {
    xyChart: {
      backgroundColor: p.paper, titleColor: p.ink, dataLabelColor: p.ink,
      xAxisTitleColor: p.ink, xAxisLabelColor: p.ink, xAxisLineColor: p.line, xAxisTickColor: p.line,
      yAxisTitleColor: p.ink, yAxisLabelColor: p.ink, yAxisLineColor: p.line, yAxisTickColor: p.line,
      plotColorPalette: p.series.join(','),
    },
    quadrantPointFill: p.accent, quadrantPointTextFill: p.ink,
    quadrantXAxisTextFill: p.ink, quadrantYAxisTextFill: p.ink, quadrantTitleFill: p.ink,
    quadrantExternalBorderStrokeFill: p.line, quadrantInternalBorderStrokeFill: p.border,
    commitLineColor: p.line, commitLabelColor: p.ink, commitLabelBackground: p.paper,
    tagLabelColor: p.ink, tagLabelBackground: p.surface, tagLabelBorder: p.border,
  };
  for (let i = 0; i < 4; i++) {
    themeVariables[`quadrant${i + 1}Fill`] = p.fills[i % p.fills.length];
    themeVariables[`quadrant${i + 1}TextFill`] = p.ink;
  }
  for (let i = 0; i < 8; i++) {
    themeVariables['git' + i] = p.series[i % p.series.length];
    themeVariables['gitInv' + i] = p.ink;
    themeVariables['gitBranchLabel' + i] = p.ink;
  }
  return {
    themeVariables,
    c4: c4Config(p),
    sankey: { labelStyle: 'outlined' },
    themeCSS: `
      .branchLabelBkg { fill: ${p.surface}; stroke: ${p.border}; }
      .branchLabel text { fill: ${p.ink}; }
      .plot > [class^="bar-plot-"] text { paint-order: stroke; stroke: ${p.paper}; stroke-width: 3px; stroke-linejoin: round; }
      .links > .link { mix-blend-mode: normal !important; }
      ${sankeyPaint(p)}
      /* C4 puts its default white label paint inline with !important. Colour the text spans,
         preserving explicitly authored element and relationship colours. */
      .c4-shape .label text[style*="fill:#FFFFFF" i] tspan { fill: ${p.ink}; }
      text[fill="#444444"]:where(svg[aria-roledescription="c4"] *) { fill: ${p.ink}; }
      [stroke="#444444"]:where(svg[aria-roledescription="c4"] *) { stroke: ${p.line}; }
      marker:is([id$="-arrowhead"], [id$="-arrowend"]) path:where(svg[aria-roledescription="c4"] *) { fill: ${p.line}; }
    `,
  };
}
