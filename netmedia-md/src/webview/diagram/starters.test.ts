import { describe, expect, it } from 'vitest';
import { STARTERS, STARTER_GROUPS } from './starters';
import { TEMPLATES } from './panels/templates';

describe('mermaid starters', () => {
  it('has five groups and eleven starters, each with a source', () => {
    expect(STARTER_GROUPS).toEqual(['Process and flow', 'Structure', 'Time and plans', 'Ideas', 'Data']);
    expect(STARTERS).toHaveLength(11);
    for (const s of STARTERS) expect(s.source.trim().length).toBeGreaterThan(10);
  });
  it('puts every starter in the slash menu under its group', () => {
    for (const s of STARTERS) expect(TEMPLATES.some((t) => t.title === 'Diagram: ' + s.label && t.section === 'Diagrams: ' + s.groupLabel)).toBe(true);
  });
});
