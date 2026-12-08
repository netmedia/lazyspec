import { describe, expect, it } from 'vitest';
import { parseFlowchart } from '../model/parse';
import { tracePaths, wordsToFlowchart } from './words';

const WORDS = `Order received
Check stock
In stock?
  yes: Pick & pack
  no: Backorder → Check stock
Ship goods
Paid?
  yes: Close order
  no: Send reminder -> Paid?`;

describe('start with words', () => {
  it('turns lines into a flowchart Mermaid parses', async () => {
    const text = wordsToFlowchart(WORDS)!;
    const r = parseFlowchart(text);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const label = (id: string) => r.graph.nodes.find((n) => n.id === id)!.label;
    const links = r.graph.edges.map((e) => `${label(e.from)} -${e.label}-> ${label(e.to)}`);
    expect(links).toEqual([
      'Order received --> Check stock', 'Check stock --> In stock?', 'In stock? -yes-> Pick & pack', 'In stock? -no-> Backorder',
      'Backorder --> Check stock', 'Pick & pack --> Ship goods', 'Ship goods --> Paid?', 'Paid? -yes-> Close order',
      'Paid? -no-> Send reminder', 'Send reminder --> Paid?',
    ]);
    const shape = (l: string) => r.graph.nodes.find((n) => n.label === l)!.shape;
    expect(shape('Order received')).toBe('stadium');
    expect(shape('In stock?')).toBe('diam');
    expect(shape('Ship goods')).toBe('rect');
    const { default: mermaid } = await import('mermaid');
    await expect(mermaid.parse(text)).resolves.toBeTruthy();
  });

  it('keeps quotes safe and ignores empty input', () => {
    expect(wordsToFlowchart('Say "hi"\nDone')).toContain('#quot;hi#quot;');
    expect(wordsToFlowchart('  \n')).toBeNull();
  });
});

describe('trace', () => {
  it('collects everything before and after a step', () => {
    const r = parseFlowchart(wordsToFlowchart('A\nB?\n  yes: C\n  no: D\nE')!);
    if (!r.ok) throw new Error(r.reason);
    const id = (l: string) => r.graph.nodes.find((n) => n.label === l)!.id;
    const t = tracePaths(r.graph, id('C'));
    expect([...t.nodes].map((n) => r.graph.nodes.find((x) => x.id === n)!.label).sort()).toEqual(['A', 'B?', 'C', 'E']);
    expect(t.edges.size).toBe(3); // A→B, B→C, C→E (B→D and D→E are off the path)
  });
});
