// A generated subgraph must claim its steps without rewriting unrelated source.
import { describe, expect, it } from 'vitest';
import { groupSelection } from './groupSelection';
import { parseFlowchart } from './parse';
import { applyGraph } from './patch';

function parse(text: string) {
  const result = parseFlowchart(text);
  if (!result.ok) throw Error(result.reason);
  return result.graph;
}

describe('grouping selected steps', () => {
  it('keeps a new group nested and preserves links declared in the parent', () => {
    const source = 'flowchart LR\n  subgraph work["Work"]\n    A["Read"] --> B["Write"] --> C["Send"]\n  end\n  %% Preserve me\n';
    const before = parse(source);
    const after = groupSelection(before, new Set(['A', 'B']), 'Compose');
    const patched = applyGraph(source, before, after);
    const roundTrip = parse(patched);
    expect(roundTrip.lanes).toEqual(expect.arrayContaining([expect.objectContaining({ id: 'compose', parent: 'work' })]));
    expect(new Map(roundTrip.nodes.map(node => [node.id, node.lane]))).toEqual(new Map([['A', 'compose'], ['B', 'compose'], ['C', 'work']]));
    expect(patched).toContain('    A --> B --> C["Send"]');
    expect(patched).toContain('  %% Preserve me\n');
  });

  it('allows selection across sibling groups without changing the unselected members', () => {
    const source = 'flowchart LR\n  subgraph one\n    A --> B\n  end\n  subgraph two\n    C --> D\n  end\n';
    const before = parse(source);
    const patched = applyGraph(source, before, groupSelection(before, new Set(['A', 'D']), 'Handoff'));
    expect(patched.indexOf('subgraph handoff')).toBeLessThan(patched.indexOf('subgraph one'));
    expect(new Map(parse(patched).nodes.map(node => [node.id, node.lane]))).toEqual(new Map([
      ['A', 'handoff'], ['D', 'handoff'], ['B', 'one'], ['C', 'two'],
    ]));
  });
  it('claims nodes ahead of siblings even when direction is written late in the parent', () => {
    const source = 'flowchart TD\n  subgraph parent\n    subgraph first\n      A --> B\n    end\n    direction LR\n    subgraph second\n      C --> D\n    end\n  end\n';
    const before = parse(source);
    const patched = applyGraph(source, before, groupSelection(before, new Set(['A', 'D']), 'Join'));
    expect(patched.indexOf('subgraph join')).toBeLessThan(patched.indexOf('subgraph first'));
    const after = parse(patched);
    expect(after.lanes.find(lane => lane.id === 'parent')?.dir).toBe('LR');
    expect(after.nodes.filter(node => node.lane === 'join').map(node => node.id)).toEqual(['A', 'D']);
  });

  it('quotes a group title containing a partial Markdown string and quotes', async () => {
    const source = 'flowchart TD\nA --> B\n';
    const before = parse(source);
    const label = '`Read`" and inspect `';
    const patched = applyGraph(source, before, groupSelection(before, new Set(['A', 'B']), label));
    expect(parse(patched).lanes[0].label).toBe(label);
    expect(patched).toContain('#96;Read`#quot;');
    const { default: mermaid } = await import('mermaid');
    await expect(mermaid.parse(patched)).resolves.toMatchObject({ diagramType: 'flowchart-v2' });
  });

});
