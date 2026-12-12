// Mermaid's activity and series renderers use separate colour scales for fills, labels and connectors.
import type { MermaidPalette } from './mermaidPalette';

export function seriesTheme(p: MermaidPalette) {
  const themeVariables: Record<string, string> = {
    faceColor: p.surface,
    pieStrokeColor: p.paper, pieStrokeWidth: '2px', pieOuterStrokeColor: p.border, pieOuterStrokeWidth: '1px',
    pieOpacity: '1', pieSectionTextColor: p.ink, pieTitleTextColor: p.ink, pieLegendTextColor: p.ink,
    pieSectionTextSize: '14px', pieTitleTextSize: '16px', pieLegendTextSize: '14px',
    gridColor: p.border, todayLineColor: p.accent, vertLineColor: p.line,
    sectionBkgColor: p.surface, sectionBkgColor2: p.surface, altSectionBkgColor: p.paper, excludeBkgColor: p.border,
    taskBkgColor: p.fills[0], taskBorderColor: p.series[0], taskTextColor: p.ink, taskTextDarkColor: p.ink,
    taskTextOutsideColor: p.ink, taskTextClickableColor: p.ink,
    activeTaskBkgColor: p.fills[1], activeTaskBorderColor: p.series[1],
    doneTaskBkgColor: p.surface, doneTaskBorderColor: p.line, critBkgColor: p.fills[3], critBorderColor: p.warning,
  };
  for (let i = 0; i < 12; i++) {
    const fill = p.fills[i % p.fills.length];
    const stroke = p.series[i % p.series.length];
    // Mindmap and timeline, pie, and journey respectively.
    themeVariables['cScale' + i] = fill;
    themeVariables['cScaleInv' + i] = stroke;
    themeVariables['cScaleLabel' + i] = p.ink;
    themeVariables['pie' + (i + 1)] = p.series[i] ?? fill;
    if (i < 8) themeVariables['fillType' + i] = fill;
    if (i < 6) themeVariables['actor' + i] = stroke;
  }
  return {
    themeVariables,
    journey: {
      actorColours: p.series, sectionFills: p.fills, sectionColours: [p.ink], textPlacement: 'tspan',
      titleColor: p.ink, titleFontFamily: p.font, titleFontSize: '16px', taskFontFamily: p.font, taskFontSize: 14,
    },
    themeCSS: `
      text.journey-section, text.task { fill: ${p.ink}; }
      text.journey-section, .pieTitleText { font-weight: 600; }
      rect.journey-section, rect.task[class*="task-type-"], circle[class^="actor-"] { stroke: ${p.border}; }
      circle.face, line.task-line, g.lineWrapper line { stroke: ${p.line}; }
      .face + g circle, .face + g .mouth { fill: ${p.ink}; stroke: ${p.ink}; }
      marker path[d="M 0,0 V 4 L6,2 Z"] { fill: ${p.line}; }
      text.slice { paint-order: stroke; stroke: ${p.paper}; stroke-width: 3px; stroke-linejoin: round; }
      .grid .tick text { stroke: none; }
      .grid .tick line { stroke: ${p.border}; }
      .eventWrapper { filter: none; }
      .timeline-node .node-bkg { stroke: ${p.border}; }
      .mindmap-node.section-root.section--1 :is(rect, path, circle, polygon) { fill: ${p.fills[0]}; stroke: ${p.accent}; }
      .mindmap-node.section-root.section--1 :is(text, tspan, span) { fill: ${p.ink}; color: ${p.ink}; }
      .edge[class*="section-edge-"] { stroke: ${p.line}; stroke-width: 2px; }
    `,
  };
}
