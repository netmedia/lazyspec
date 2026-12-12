// Owns the drawing standard for flowchart symbols: colour tokens per palette (light, dark, print), the nine shape families,
// the `classDef fam_*` lines that apply a family to a node, and the Mermaid config every render uses. Pure data and string
// building, no DOM. Report Figure is a flat documentation style. Blueprint uses cooler surfaces and squarer shapes.
// Print uses shape, stroke width and dashes to preserve meaning in black and white.

import type { DiagramStyle } from '../../../protocol';

export type FamilyKey = 'event' | 'process' | 'decision' | 'human' | 'io' | 'document' | 'storage' | 'control' | 'note';

/** The palettes a diagram renders in: the two VS Code theme kinds, and print (PDF export), which is always light. */
export type Palette = 'light' | 'dark' | 'print';

export type TokenName =
  | 'surface' | 'subtle' | 'border' | 'strong' | 'muted' | 'fg' | 'mutedText'
  | 'accent' | 'accentBg' | 'accentText' | 'attention' | 'attentionBg' | 'attentionText' | 'data' | 'dataBg' | 'dataText'
  | 'line' | 'cluster' | 'clusterBorder';

export type Tokens = Record<TokenName, string>;

/** Report Figure uses GitHub Primer colours, with stronger strokes for connectors and group boundaries. */
export const TOKENS: Record<Palette, Tokens> = {
  light: {
    surface: '#ffffff', subtle: '#f6f8fa', border: '#d0d7de', strong: '#59636e', muted: '#8c959f', fg: '#1f2328', mutedText: '#59636e',
    accent: '#3273ae', accentBg: '#e9f3fc', accentText: '#0a3069', attention: '#986905', attentionBg: '#fff7dd', attentionText: '#4d2d00',
    data: '#7857ad', dataBg: '#f4effa', dataText: '#3e1f79',
    line: '#59636e', cluster: '#f6f8fa', clusterBorder: '#afb8c1',
  },
  dark: {
    surface: '#161b22', subtle: '#1c2128', border: '#3d444d', strong: '#9198a1', muted: '#6e7681', fg: '#e6edf3', mutedText: '#9198a1',
    accent: '#1f6feb', accentBg: '#0c2d6b', accentText: '#cae8ff', attention: '#9e6a03', attentionBg: '#2e2208', attentionText: '#f8e3a1',
    data: '#8957e5', dataBg: '#271052', dataText: '#e2c5ff',
    line: '#9198a1', cluster: '#11161d', clusterBorder: '#505965',
  },
  print: {
    surface: '#ffffff', subtle: '#ffffff', border: '#000000', strong: '#000000', muted: '#000000', fg: '#000000', mutedText: '#000000',
    accent: '#000000', accentBg: '#ffffff', accentText: '#000000', attention: '#000000', attentionBg: '#ffffff', attentionText: '#000000',
    data: '#000000', dataBg: '#ffffff', dataText: '#000000',
    line: '#000000', cluster: '#ffffff', clusterBorder: '#8c959f',
  },
};

const BLUEPRINT: Record<Exclude<Palette, 'print'>, Partial<Tokens>> = {
  light: {
    surface: '#f4f9ff', subtle: '#e4f0fa', border: '#6686a3', strong: '#20496b', muted: '#6686a3', fg: '#132e46', mutedText: '#3a5872',
    accent: '#21689b', accentBg: '#d8edf9', accentText: '#123a59',
    line: '#426988', cluster: '#eaf3fb', clusterBorder: '#819db6',
  },
  dark: {
    surface: '#192d40', subtle: '#203951', border: '#6d8ca8', strong: '#b5d4ef', muted: '#7595b0', fg: '#e6f2ff', mutedText: '#a8bfd5',
    accent: '#82caef', accentBg: '#224963', accentText: '#e1f5ff',
    line: '#8cb2d1', cluster: '#142435', clusterBorder: '#5c7e9b',
  },
};

function tokensFor(palette: Palette, style: DiagramStyle): Tokens {
  return style === 'blueprint' && palette !== 'print' ? { ...TOKENS[palette], ...BLUEPRINT[palette] } : TOKENS[palette];
}

export interface FamilyDef {
  name: string;
  meaning: string;
  /** Token names; `none` for fill means transparent. */
  fill: TokenName | 'none';
  stroke: TokenName;
  text: TokenName;
  /** Stroke width in px. */
  width: number;
  /** stroke-dasharray, '' for solid. */
  dash: string;
}

export const FAMILIES: Record<FamilyKey, FamilyDef> = {
  event: { name: 'Terminal', meaning: 'Process starts, ends or reacts to an event', fill: 'subtle', stroke: 'strong', text: 'fg', width: 1.5, dash: '' },
  process: { name: 'Process', meaning: 'Work done by a person or system; the default', fill: 'surface', stroke: 'border', text: 'fg', width: 1, dash: '' },
  decision: { name: 'Decision', meaning: 'Logic branches on a condition', fill: 'accentBg', stroke: 'accent', text: 'accentText', width: 1.5, dash: '' },
  human: { name: 'Manual', meaning: 'Done by hand, outside a system', fill: 'surface', stroke: 'strong', text: 'fg', width: 1, dash: '4 3' },
  io: { name: 'Data I/O', meaning: 'Data enters or leaves: forms, screens, feeds', fill: 'dataBg', stroke: 'data', text: 'dataText', width: 1, dash: '' },
  document: { name: 'Document', meaning: 'Files and paper: invoice, contract, report', fill: 'subtle', stroke: 'border', text: 'fg', width: 1, dash: '' },
  storage: { name: 'Storage', meaning: 'System of record: database, ERP, object store', fill: 'dataBg', stroke: 'data', text: 'dataText', width: 1.5, dash: '' },
  control: { name: 'Wait / control', meaning: 'Delay, merge, split, loop', fill: 'attentionBg', stroke: 'attention', text: 'attentionText', width: 1, dash: '' },
  note: { name: 'Annotation', meaning: 'Explanation; never part of the flow', fill: 'none', stroke: 'muted', text: 'mutedText', width: 1, dash: '2 2' },
};

const FAMILY_KEYS = Object.keys(FAMILIES) as FamilyKey[];

const color = (t: Tokens, k: TokenName | 'none'): string => (k === 'none' ? 'transparent' : t[k]);

/** One `classDef fam_<key> …` line per family (only those in `used` when given), unindented. */
export function classDefsFor(palette: Palette, used?: ReadonlySet<FamilyKey>, style: DiagramStyle = 'report'): string[] {
  const t = tokensFor(palette, style);
  return FAMILY_KEYS.filter((k) => !used || used.has(k)).map((k) => {
    const f = FAMILIES[k];
    const dash = f.dash ? `,stroke-dasharray:${f.dash}` : '';
    return `classDef fam_${k} fill:${color(t, f.fill)},stroke:${color(t, f.stroke)},color:${color(t, f.text)},stroke-width:${f.width}px${dash}`;
  });
}

/** The object for `mermaid.initialize`. No fontFamily: the editor sets its own. */
export function mermaidConfig(palette: Palette, style: DiagramStyle = 'report'): Record<string, unknown> {
  const t = tokensFor(palette, style);
  const screen = palette !== 'print';
  const blueprint = screen && style === 'blueprint';
  return {
    theme: 'base',
    look: screen ? 'neo' : 'classic',
    layout: 'elk',
    ...(screen ? { themeCSS: `
      .edgeLabel text { font-weight: 550; }
      .edgeLabel rect { opacity: 1; rx: 3px; }
      .cluster-label :is(text, span) { font-size: 12px; font-weight: 600; fill: ${t.mutedText}; color: ${t.mutedText}; }
      .cluster[data-look="neo"] > rect { rx: ${blueprint ? 2 : 8}px; stroke: ${t.clusterBorder}; }
    ` } : {}),
    themeVariables: {
      darkMode: palette === 'dark',
      background: t.surface,
      fontSize: screen ? '14px' : '13px',
      primaryColor: t.surface,
      primaryTextColor: t.fg,
      primaryBorderColor: t.border,
      nodeBorder: t.border,
      lineColor: t.line,
      arrowheadColor: t.strong,
      textColor: t.fg,
      clusterBkg: t.cluster,
      clusterBorder: t.clusterBorder,
      titleColor: screen ? t.fg : t.mutedText,
      edgeLabelBackground: t.surface,
      radius: blueprint ? 3 : 6,
      strokeWidth: 1.25,
      useGradient: false,
      dropShadow: 'none',
    },
    flowchart: {
      curve: 'linear', nodeSpacing: 36, rankSpacing: 44, padding: 12,
      ...(screen ? { subGraphTitleMargin: { top: 10, bottom: 8 } } : {}),
    },
  };
}
