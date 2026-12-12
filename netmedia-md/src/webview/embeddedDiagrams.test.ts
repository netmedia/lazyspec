// renderDiagrams: one bad fence never costs the others their preview; at most 16 previews; the Guide still gets a plain array.
// The renderer is a stub (the real one is covered by the Mermaid tests).
import { describe, expect, it, vi } from 'vitest';

vi.hoisted(() => { (globalThis as unknown as { acquireVsCodeApi: unknown }).acquireVsCodeApi = () => ({ postMessage: () => {} }); });
vi.mock('./preview/mermaid', () => ({
  renderMermaidSvg: async (source: string, scheme: string, phone = false) => { if (source.includes('BROKEN')) throw new Error('Parse error'); return phone && source.includes('NOPHONE') ? null : '<svg data-s="' + scheme + (phone ? '-phone' : '') + '"/>'; },
}));

import { MAX_DIAGRAM_PREVIEWS, renderDiagrams, renderDiagramsDetailed } from './embeddedDiagrams';

const fence = (lang: string, source: string) => '```' + lang + '\n' + source + '\n```\n\n';

describe('renderDiagrams', () => {
  it('skips a failing fence per fence and reports it', async () => {
    const md = fence('mermaid', 'flowchart TD\n  A --> B') + fence('mermaid', 'flowchart TD\n  BROKEN') + fence('js', 'not a diagram');
    const { previews, errors } = await renderDiagramsDetailed(md);
    expect(previews.map((p) => p.lang)).toEqual(['mermaid']);
    expect(previews[0]).toMatchObject({ light: '<svg data-s="light"/>', dark: '<svg data-s="dark"/>' });
    expect(errors.map((e) => e.error)).toEqual(['Parse error']);
  });

  it('adds the phone-width pair, repeating the article image for a chart without a phone form', async () => {
    const { previews } = await renderDiagramsDetailed(fence('mermaid', 'flowchart TD\n  A --> B') + fence('mermaid', 'sequenceDiagram\n  NOPHONE'));
    expect(previews[0]).toMatchObject({ lightNarrow: '<svg data-s="light-phone"/>', darkNarrow: '<svg data-s="dark-phone"/>' });
    expect(previews[1]).toMatchObject({ lightNarrow: previews[1].light, darkNarrow: previews[1].dark });
  });

  it('keeps the Guide shape: a plain array of previews, failures logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await renderDiagrams(fence('mermaid', 'flowchart TD\n  BROKEN') + fence('mermaid', 'flowchart TD\n  A --> B'));
    expect(Array.isArray(result)).toBe(true);
    expect(result).toHaveLength(1);
    expect(result[0].lang).toBe('mermaid');
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('caps the previews at 16 and lists the rest as errors', async () => {
    const md = Array.from({ length: 20 }, (_, i) => fence('mermaid', 'flowchart TD\n  A' + i + ' --> B')).join('');
    const { previews, errors } = await renderDiagramsDetailed(md);
    expect(MAX_DIAGRAM_PREVIEWS).toBe(16);
    expect(previews).toHaveLength(16);
    expect(errors).toHaveLength(4);
  });
});
