// Theme roles common to directed diagrams; chart renderers have their own colour scales.
import { chartTheme } from './mermaidChartTheme';
import type { MermaidPalette } from './mermaidPalette';
import { seriesTheme } from './mermaidSeriesTheme';
import { FAMILIES, type FamilyKey } from '../diagram/shapes/families';

export function screenDiagramTheme(base: Record<string, unknown>, p: MermaidPalette, dark: boolean) {
  const { themeVariables: charts, themeCSS: chartCSS, ...chartOptions } = chartTheme(p);
  const { themeVariables: series, themeCSS: seriesCSS, ...seriesOptions } = seriesTheme(p);
  const variables = base.themeVariables as Record<string, unknown>;
  return {
    ...base, ...chartOptions, ...seriesOptions,
    fontFamily: p.font,
    sequence: { actorFontFamily: p.font, noteFontFamily: p.font, messageFontFamily: p.font },
    themeVariables: {
      ...variables, ...charts, ...series,
      darkMode: dark, fontFamily: p.font, background: p.paper, textColor: p.ink, titleColor: p.ink,
      primaryColor: p.paper, secondaryColor: p.fills[0], tertiaryColor: p.surface,
      primaryTextColor: p.ink, secondaryTextColor: p.ink, tertiaryTextColor: p.ink,
      primaryBorderColor: p.border, secondaryBorderColor: p.accent, tertiaryBorderColor: p.border,
      mainBkg: p.paper, nodeBorder: p.border, nodeTextColor: p.ink,
      clusterBkg: p.surface, clusterBorder: p.border, lineColor: p.line, arrowheadColor: p.line,
      edgeLabelBackground: p.paper, noteBkgColor: p.fills[3], noteTextColor: p.ink, noteBorderColor: p.warning,
      actorBkg: p.surface, actorBorder: p.border, actorTextColor: p.ink, actorLineColor: p.line,
      signalColor: p.line, signalTextColor: p.ink, labelBoxBkgColor: p.surface, labelTextColor: p.ink,
      activationBkgColor: p.fills[0], activationBorderColor: p.accent,
      stateBkg: p.paper, stateBorder: p.border, stateLabelColor: p.ink,
      transitionColor: p.line, transitionLabelColor: p.ink, labelBackgroundColor: p.paper,
      compositeBackground: p.surface, compositeTitleBackground: p.fills[0], altBackground: p.paper,
      classText: p.ink, rowOdd: p.paper, rowEven: p.surface,
      attributeBackgroundColorOdd: p.paper, attributeBackgroundColorEven: p.surface,
      requirementBackground: p.surface, requirementBorderColor: p.border, requirementTextColor: p.ink,
      relationColor: p.line, relationLabelColor: p.ink, relationLabelBackground: p.paper,
      useGradient: false, dropShadow: 'none',
    },
    themeCSS: `${base.themeCSS ?? ''}
      .stateGroup .alt-composit { fill: ${p.surface}; }
      .statediagram .edgeLabel { color: ${p.ink}; }
      ${seriesCSS}
      ${chartCSS}`,
  };
}

/** Recolour only the family definitions appended by styleForRender. Authored styles
 * and name collisions in the input remain under the author's control. */
export function themeFlowFamilies(styled: string, source: string, p: MermaidPalette): string {
  if (styled === source || !styled.includes('classDef fam_')) return styled;
  const colors: Record<string, string> = {
    surface: p.paper, subtle: p.surface, border: p.border, strong: p.line, muted: p.line, fg: p.ink, mutedText: p.ink,
    accentBg: p.fills[0], accent: p.accent, accentText: p.ink, dataBg: p.fills[1], data: p.series[1], dataText: p.ink,
    attentionBg: p.fills[3], attention: p.warning, attentionText: p.ink, none: 'transparent',
  };
  const firstAddedLine = source.split('\n').length - Number(source.endsWith('\n'));
  return styled.split('\n').map((line, i) => {
    const family = i >= firstAddedLine && /^\s*classDef fam_([a-z]+)_* /.exec(line)?.[1];
    if (!family || !Object.hasOwn(FAMILIES, family)) return line;
    const token = FAMILIES[family as FamilyKey];
    return line.replace(/fill:[^,]+,stroke:[^,]+,color:[^,]+/, `fill:${colors[token.fill]},stroke:${colors[token.stroke]},color:${colors[token.text]}`);
  }).join('\n');
}
