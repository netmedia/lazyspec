import { describe, expect, it } from 'vitest';
import { SHAPES } from './catalog';
import { classDefsFor } from './families';
import { styleForRender } from './style';

const FLOW = ['flowchart TD', '    a(["Start"]) --> b{"OK?"}', '    b --> c["Work"]'].join('\n');

describe('styleForRender', () => {
  it('appends only needed classDefs and class lines', () => {
    const out = styleForRender(FLOW, 'light');
    expect(out.startsWith(FLOW + '\n')).toBe(true);
    const added = out.slice(FLOW.length + 1).split('\n');
    expect(added).toEqual([
      ...classDefsFor('light', new Set(['event', 'decision', 'process'] as const)).map((l) => '    ' + l),
      '    class a fam_event',
      '    class b fam_decision',
      '    class c fam_process',
    ]);
  });

  it('respects authored class and style', () => {
    const src = FLOW + '\n    class a mine\n    style b fill:#fff\n    c:::cls';
    const out = styleForRender(src, 'dark');
    // every node is author-styled, so nothing is appended at all
    expect(out).toBe(src);
  });

  it('keeps authored family class definitions distinct from the generated ones', () => {
    const src = 'flowchart TD\n  a([Start]) --> b([End])\n  classDef fam_event fill:#fed\n  class a fam_event';
    const out = styleForRender(src, 'light');
    expect(out.startsWith(src + '\n')).toBe(true);
    expect(out.match(/classDef fam_event /g)).toHaveLength(1);
    expect(out).toContain('class b fam_event_');
  });

  it('leaves high-contrast and non-flowchart text unchanged', () => {
    expect(styleForRender(FLOW, 'high-contrast')).toBe(FLOW);
    const seq = 'sequenceDiagram\n    A->>B: hi';
    expect(styleForRender(seq, 'light')).toBe(seq);
  });

  it('keeps CRLF and a trailing newline', () => {
    const out = styleForRender('flowchart TD\r\n    a["x"]\r\n', 'light');
    expect(out).toMatch(/\r\n$/);
    expect(out.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('produces classDefs that Mermaid parses for every shape', async () => {
    const { default: mermaid } = await import('mermaid');
    for (const s of SHAPES) {
      for (const theme of ['light', 'dark', 'print'] as const) {
        const src = [
          'flowchart LR',
          `    n@{ shape: ${s.key}, label: "x" }`,
          ...classDefsFor(theme, new Set([s.family])).map((l) => '    ' + l),
          `    class n fam_${s.family}`,
        ].join('\n');
        await expect(mermaid.parse(src), s.key).resolves.toBeTruthy();
      }
    }
  });
});
