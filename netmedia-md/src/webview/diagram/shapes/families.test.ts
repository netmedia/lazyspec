import { describe, expect, it } from 'vitest';
import { classDefsFor, FAMILIES, mermaidConfig, TOKENS, type FamilyKey, type Palette } from './families';

const PALETTES: Palette[] = ['light', 'dark', 'print'];

describe('families', () => {
  it('emits one classDef per family in every palette', () => {
    for (const palette of PALETTES) {
      const lines = classDefsFor(palette);
      expect(lines).toHaveLength(Object.keys(FAMILIES).length);
      for (const l of lines) expect(l).toMatch(/^classDef fam_[a-z]+ fill:[^,]+,stroke:[^,]+,color:[^,]+,stroke-width:[\d.]+px(,stroke-dasharray:[\d ]+)?$/);
    }
  });

  it('tints decisions, waits and data; transparent notes; dashes where set', () => {
    const t = TOKENS.light;
    expect(classDefsFor('light', new Set<FamilyKey>(['decision']))).toEqual([
      `classDef fam_decision fill:${t.accentBg},stroke:${t.accent},color:${t.accentText},stroke-width:1.5px`,
    ]);
    expect(classDefsFor('light', new Set<FamilyKey>(['control']))[0]).toContain(`fill:${t.attentionBg},stroke:${t.attention}`);
    expect(classDefsFor('light', new Set<FamilyKey>(['storage']))[0]).toContain(`fill:${t.dataBg},stroke:${t.data}`);
    expect(classDefsFor('dark', new Set<FamilyKey>(['note']))[0]).toBe(
      `classDef fam_note fill:transparent,stroke:${TOKENS.dark.muted},color:${TOKENS.dark.mutedText},stroke-width:1px,stroke-dasharray:2 2`,
    );
    expect(classDefsFor('light', new Set<FamilyKey>(['human']))[0]).toContain('stroke-dasharray:4 3');
  });

  it('gives terminal points a neutral fill and readable text in either theme', () => {
    for (const palette of ['light', 'dark'] as const) {
      const t = TOKENS[palette];
      expect(classDefsFor(palette, new Set<FamilyKey>(['event']))[0]).toContain(`fill:${t.subtle},stroke:${t.strong},color:${t.fg}`);
    }
  });

  it('prints black on white: no colour but ink, terminals outlined', () => {
    const colours = new Set(classDefsFor('print').flatMap((l) => l.match(/#[0-9a-f]{6}/g) ?? []));
    expect([...colours].sort()).toEqual(['#000000', '#ffffff']);
    expect(classDefsFor('print', new Set<FamilyKey>(['event']))[0]).toContain('fill:#ffffff,stroke:#000000,color:#000000');
  });

  it('builds the mermaid config: base theme, neo look on screen, classic flat print, no font family', () => {
    const cfg = (p: Palette) => mermaidConfig(p) as { theme: string; look: string; layout: string; themeVariables: Record<string, unknown> };
    const dark = cfg('dark');
    expect(dark.theme).toBe('base');
    expect(dark.layout).toBe('elk');
    expect(dark.look).toBe('neo');
    expect(dark.themeVariables.darkMode).toBe(true);
    expect(dark.themeVariables.background).toBe(TOKENS.dark.surface);
    expect(dark.themeVariables.dropShadow).toBe('none');
    expect('fontFamily' in dark.themeVariables).toBe(false);
    const light = cfg('light');
    expect(light.look).toBe('neo');
    expect(light.themeVariables.darkMode).toBe(false);
    expect(light.themeVariables.dropShadow).toBe('none');
    const print = cfg('print');
    expect(print.look).toBe('classic');
    expect(print.themeVariables.darkMode).toBe(false);
    expect(print.themeVariables.dropShadow).toBe('none');
    expect(print.themeVariables.lineColor).toBe('#000000');
  });

  it('changes screen colours and geometry for Blueprint while retaining the print preset', () => {
    for (const palette of ['light', 'dark'] as const) {
      expect(classDefsFor(palette, undefined, 'blueprint')).not.toEqual(classDefsFor(palette));
      expect(mermaidConfig(palette, 'blueprint')).toMatchObject({ themeVariables: { radius: 3 } });
    }
    expect(classDefsFor('print', undefined, 'blueprint')).toEqual(classDefsFor('print'));
    expect(mermaidConfig('print', 'blueprint')).toEqual(mermaidConfig('print'));
  });
});
