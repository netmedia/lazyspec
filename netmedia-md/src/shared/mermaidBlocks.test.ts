import { describe, expect, it } from 'vitest';
import { bodyEdit, mermaidBlocks, relocate, tabMarkdown } from './mermaidBlocks';

const apply = (text: string, e: { start: number; end: number; text: string }) => text.slice(0, e.start) + e.text + text.slice(e.end);

describe('mermaid blocks', () => {
  it('finds top-level blocks with exact body offsets', () => {
    const text = '# T\n\n```mermaid\nflowchart TD\n  a --> b\n```\n\ntext\n\n~~~ Mermaid\ngraph LR\n~~~\n';
    const bs = mermaidBlocks(text);
    expect(bs.map((b) => b.body)).toEqual(['flowchart TD\n  a --> b', 'graph LR']);
    expect(text.slice(bs[0].bodyStart, bs[0].bodyEnd)).toBe('flowchart TD\n  a --> b');
    expect(bs.map((b) => b.index)).toEqual([0, 1]);
  });

  it('ignores a mermaid fence inside another code fence and other languages', () => {
    const text = '````markdown\n```mermaid\nnot a block\n```\n````\n\n```js\nx\n```\n\n```mermaid\nflowchart TD\n```\n';
    expect(mermaidBlocks(text).map((b) => b.body)).toEqual(['flowchart TD']);
  });

  it('strips and restores quote and list prefixes, keeps CRLF', () => {
    const text = '> ```mermaid\r\n> flowchart TD\r\n>\r\n>   a --> b\r\n> ```\r\n\r\n- ```mermaid\r\n  graph LR\r\n  ```\r\n';
    const [q, l] = mermaidBlocks(text);
    expect(q.prefix).toBe('> ');
    expect(q.body).toBe('flowchart TD\n\n  a --> b');
    expect(l.prefix).toBe('  ');
    expect(l.body).toBe('graph LR');
    const out = apply(text, bodyEdit(q, 'flowchart LR\n\n  a --> c', '\r\n'));
    expect(out).toBe('> ```mermaid\r\n> flowchart LR\r\n>\r\n>   a --> c\r\n> ```\r\n\r\n- ```mermaid\r\n  graph LR\r\n  ```\r\n');
    expect(mermaidBlocks(out)[1].body).toBe('graph LR');
  });

  it('writes into an empty block and handles an unclosed fence', () => {
    const text = 'x\n\n```mermaid\n```\n';
    const [b] = mermaidBlocks(text);
    expect(b.body).toBe('');
    expect(apply(text, bodyEdit(b, 'flowchart TD', '\n'))).toBe('x\n\n```mermaid\nflowchart TD\n```\n');
    expect(mermaidBlocks('```mermaid\nflowchart TD\n  a').map((x) => x.body)).toEqual(['flowchart TD\n  a']);
  });

  it('relocates a block after edits elsewhere', () => {
    const before = mermaidBlocks('```mermaid\nA\n```\n\n```mermaid\nB\n```\n');
    expect(relocate(before, 1, 'B')?.body).toBe('B');
    const moved = mermaidBlocks('```mermaid\nNEW\n```\n\n```mermaid\nA\n```\n\n```mermaid\nB\n```\n');
    expect(relocate(moved, 1, 'B')?.index).toBe(2); // a block was inserted above: found by its body
    expect(relocate(mermaidBlocks('```mermaid\nA\n```\n'), 1, 'B')).toBeUndefined();
    // edited elsewhere (same count) → same index; deleted (one fewer) → gone, never the neighbour
    expect(relocate(mermaidBlocks('```mermaid\nA\n```\n\n```mermaid\nB2\n```\n'), 1, 'B', 2)?.body).toBe('B2');
    expect(relocate(mermaidBlocks('```mermaid\nA\n```\n\n```mermaid\nC\n```\n'), 1, 'B', 3)).toBeUndefined();
  });

  it('builds the one-block tab document', () => {
    expect(tabMarkdown('flowchart TD')).toBe('```mermaid\nflowchart TD\n```\n');
    expect(mermaidBlocks(tabMarkdown('flowchart TD\n  a'))[0].body).toBe('flowchart TD\n  a');
  });
});
