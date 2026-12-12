import { describe, expect, it } from 'vitest';
import { QUICK_KEYS, TOOLBAR, hasIcon, icon, resolveShape, shortName, SHAPES } from './catalog';
import { FAMILIES, type FamilyKey } from './families';

describe('shape catalog', () => {
  it('has the 53 Mermaid 12.3 shapes with unique keys', () => {
    expect(SHAPES).toHaveLength(53);
    expect(new Set(SHAPES.map((s) => s.key)).size).toBe(53);
  });

  it('resolves every key and alias, case-insensitively, to its own shape', () => {
    for (const s of SHAPES) {
      expect(resolveShape(s.key)).toBe(s);
      expect(resolveShape(s.key.toUpperCase())).toBe(s);
      for (const a of s.aliases) expect(resolveShape(a)).toBe(s);
    }
    expect(resolveShape('diamond')?.key).toBe('diam');
    expect(resolveShape('nope')).toBeUndefined();
  });

  it('has no alias collisions across shapes', () => {
    const seen = new Map<string, string>();
    for (const s of SHAPES) {
      for (const name of [s.key, ...s.aliases]) {
        expect(seen.get(name), `${name} used by ${seen.get(name)} and ${s.key}`).toBeUndefined();
        seen.set(name, s.key);
      }
    }
  });

  it('maps the classic delimiters', () => {
    const classic = Object.fromEntries(SHAPES.filter((s) => s.classic).map((s) => [s.key, s.classic!.join(' ')]));
    expect(Object.keys(classic).sort()).toEqual(
      ['circle', 'cyl', 'dbl-circ', 'diam', 'fr-rect', 'hex', 'lean-l', 'lean-r', 'odd', 'rect', 'rounded', 'stadium', 'trap-b', 'trap-t'],
    );
  });

  it('has toolbar and quick-menu keys that exist, with drawn icons in the SVG namespace', () => {
    expect(TOOLBAR.map(([k]) => k)).toEqual(['stadium', 'rect', 'diam', 'fr-rect', 'trap-t', 'delay', 'lean-r', 'doc', 'cyl']);
    for (const k of [...TOOLBAR.map(([key]) => key), ...QUICK_KEYS]) {
      expect(resolveShape(k)?.key).toBe(k);
      expect(hasIcon(k)).toBe(true);
      expect(icon(k)).toMatch(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 28 18"/);
      const el = new DOMParser().parseFromString(icon(k), 'image/svg+xml').documentElement;
      expect(el.namespaceURI).toBe('http://www.w3.org/2000/svg');
    }
    for (const sh of SHAPES) expect(hasIcon(sh.key), sh.key).toBe(true); // every row of More shapes has a drawn icon
    expect(shortName('stadium')).toBe('Start / End');
    expect(shortName('hex')).toBe('Prepare conditional');
  });

  it('uses every family', () => {
    for (const f of Object.keys(FAMILIES) as FamilyKey[]) expect(SHAPES.some((s) => s.family === f)).toBe(true);
    for (const s of SHAPES) expect(FAMILIES[s.family]).toBeDefined();
  });
});
