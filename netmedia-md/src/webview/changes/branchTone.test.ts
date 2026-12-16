// Three-way projections across inline edits, whole blocks, and cancelled branch changes.
import { describe, expect, it } from 'vitest';
import { Editor } from '@tiptap/core';
import { docFromJSON, parse, splitFrontmatter } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { classifyBranch } from './branchTone';
import { computeChanges } from './diff';
import { showChanges, TrackChanges } from './plugin';

function compare(base: string, head: string, current: string) {
  const doc = docFromJSON(parse(splitFrontmatter(current).body));
  const all = computeChanges(doc, base, current, true), working = computeChanges(doc, head, current, true);
  const result = classifyBranch(all, working);
  const inserted = result.changes.flatMap(c => c.inserted.map(r => [doc.textBetween(r.from, r.to), r.origin]));
  return { ...result, inserted, all, working };
}

describe('classifyBranch', () => {
  it('puts branch markers on the added list item and table row and on the changed code block', () => {
    const base = [
      '- List anchor', '| Name | Value |\n| --- | --- |\n| Keep | One |',
      '```ts\nconst first = 1;\nconst third = 3;\nconst fourth = 4;\nconst fifth = 5;\n```',
    ].join('\n\n');
    const current = base.replace('List anchor', 'List anchor\n- Branch item')
      .replace('| Keep | One |', '| Keep | One |\n| Branch | Row |')
      .replace('const first = 1;', 'const first = 1;\nconst second = 2;');
    const { changes } = compare(base, current, current);
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
    try {
      showChanges(editor, changes, undefined, () => {}, current);
      const dom = editor.view.dom;
      expect(dom.querySelector('li.md-change-block.md-change-branch')?.textContent).toBe('Branch item');
      expect(dom.querySelector('tr.md-change-block.md-change-branch')?.textContent).toBe('BranchRow');
      expect(dom.querySelector('pre.md-change-block.md-change-branch .md-change-code-inserted')?.textContent).toContain('const second = 2;');
      expect(dom.querySelector('.md-from-git')).toBeNull();
      expect(editor.isEditable).toBe(true);
    } finally { editor.destroy(); }
  });

  it('marks a committed paragraph addition as branch', () => {
    const head = 'Intro\n\nCommitted';
    const { changes, inserted } = compare('Intro', head, head);
    expect(changes).toMatchObject([{ kind: 'added', origin: 'branch' }]);
    expect(inserted).toEqual([['Committed', 'branch']]);
  });

  it('splits a working insertion inside a committed addition with different block kinds', () => {
    const { all, working, changes, inserted, counts } = compare('Intro', 'Intro\n\nOne two', 'Intro\n\nOne extra two');
    expect(all.changes[0].kind).toBe('added');
    expect(working.changes[0].kind).toBe('changed');
    expect(changes.map(c => c.origin)).toEqual(['branch', 'working']);
    expect(inserted).toEqual([['One ', 'branch'], [' two', 'branch'], ['extra', 'working']]);
    expect(counts).toEqual({ added: 1, removed: 0, changed: 1, moved: 0 });
    expect(all.changes[0].origin).toBeUndefined();
    expect(working.changes[0].inserted[0].origin).toBeUndefined();
  });

  it('keeps a committed deletion read-only', () => {
    const { changes } = compare('First\n\nGone', 'First', 'First');
    expect(changes).toMatchObject([{ kind: 'removed', origin: 'branch', removedMarkdown: 'Gone' }]);
  });

  it('preserves a working deletion of committed text even when the merge-base comparison is empty', () => {
    const { changes, all } = compare('First', 'First\n\nNew', 'First');
    expect(all.changes).toEqual([]);
    expect(changes).toMatchObject([{ kind: 'removed', origin: 'working', removedMarkdown: 'New' }]);
  });

  it('separates committed and working block deletions grouped at the same anchor', () => {
    const { changes } = compare('## Scope\n\nDetails\n\nEnd', 'Details\n\nEnd', 'End');
    expect(changes).toMatchObject([
      { kind: 'removed', origin: 'branch', removedMarkdown: '## Scope', detail: 'heading' },
      { kind: 'removed', origin: 'working', removedMarkdown: 'Details' },
    ]);
  });

  it('retains a committed markup spelling beside a working spelling change on another line', () => {
    const { changes } = compare('**one**\n\n**two**', '__one__\n\n**two**', '__one__\n\n__two__');
    expect(changes).toMatchObject([
      { detail: 'source', origin: 'branch', previousValue: '**one**', currentValue: '__one__' },
      { detail: 'source', origin: 'working', previousValue: '**two**', currentValue: '__two__' },
    ]);
  });

  it('retains committed separator whitespace and a separate working final newline', () => {
    const { changes } = compare('First\n\nNext', 'First\n\n\nNext', 'First\n\n\nNext\n');
    expect(changes).toMatchObject([
      { detail: 'source', origin: 'branch', previousValue: '↵↵', currentValue: '↵↵↵' },
      { detail: 'source', origin: 'working', previousValue: '∅', currentValue: '↵' },
    ]);
  });

  it('matches removed words by anchor and text, preserving distinct history at one anchor', () => {
    const { changes } = compare('A cat ran.', 'A dog ran.', 'A hen ran.');
    expect(changes).toMatchObject([
      { origin: 'branch', inserted: [], removed: [{ at: 3, text: 'cat', origin: 'branch' }] },
      { origin: 'working', removed: [{ at: 3, text: 'dog', origin: 'working' }] },
    ]);
    const ordinary = compare('A cat ran.', 'A cat ran.', 'A hen ran.');
    expect(ordinary.changes).toMatchObject([{ origin: 'working', removed: [{ text: 'cat' }] }]);
  });

  it.each([
    ['a bar b', ' foo', ' bar'],
    ['a foo b', ' bar', ' foo'],
  ])('splits adjacent committed and working deletions with HEAD %s', (head, branch, working) => {
    const current = 'a b';
    const { changes } = compare('a foo bar b', head, current);
    expect(changes.flatMap(c => c.removed.map(item => [item.text, item.origin]))).toEqual([
      [branch, 'branch'], [working, 'working'],
    ]);
    const editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), TrackChanges], content: parse(current) });
    try {
      showChanges(editor, changes, undefined, () => {}, current);
      const dom = editor.view.dom;
      const strikes = [...dom.querySelectorAll('.md-change-removed')];
      const isBranch = (strike: Element) => strike.closest('.md-change-history')?.classList.contains('md-change-branch');
      expect(strikes).toHaveLength(2);
      expect(strikes.find(isBranch)?.textContent).toBe(branch.trim());
      expect(strikes.find(strike => !isBranch(strike))?.textContent).toBe(working.trim());
    } finally { editor.destroy(); }
  });

  it('splits adjacent deletions inside one word', () => {
    const { changes } = compare('cat stays here', 'ca stays here', 'c stays here');
    expect(changes.flatMap(c => c.removed.map(item => [item.text, item.origin]))).toEqual([
      ['t', 'branch'], ['a', 'working'],
    ]);
  });

  it('keeps only the committed deletion between two working deletions at one anchor', () => {
    const { changes } = compare('a foo bar baz b', 'a foo baz b', 'a b');
    expect(changes.flatMap(c => c.removed.map(item => [item.text, item.origin]))).toEqual([
      [' bar', 'branch'], [' foo baz', 'working'],
    ]);
  });

  it('keeps both removal runs when matching the working text requires an insertion', () => {
    const { changes } = compare('a fox bar baz b', 'a foo baz b', 'a b');
    expect(changes.flatMap(c => c.removed.map(item => [item.text, item.origin]))).toEqual([
      [' fox bar baz', 'branch'], [' foo baz', 'working'],
    ]);
  });

  it('keeps identical removed words at different positions separate', () => {
    const { changes } = compare('cat runs\n\ncat sleeps', 'runs\n\ncat sleeps', 'runs\n\nsleeps');
    expect(changes.map(c => [c.origin, c.removed[0]?.text.trim()])).toEqual([['branch', 'cat'], ['working', 'cat']]);
  });

  it('consumes only one exact match for repeated removed lines at the same anchor', () => {
    const code = (lines: string) => `\`\`\`text\nstart\n${lines}end\n\`\`\``;
    const { changes } = compare(code('gone\ngone\n'), code('gone\n'), code(''));
    const removed = changes.flatMap(c => c.removed);
    expect(removed.map(item => [item.text, item.origin])).toEqual([
      ['gone\n', 'branch'], ['gone\n', 'working'],
    ]);
    expect(removed[0].at).toBe(removed[1].at);
  });

  it('keeps property history separate at position zero and assigns the current value once', () => {
    const yaml = (a: string, b: string) => `---\na: ${a}\nb: ${b}\n---\nBody`;
    const { changes } = compare(yaml('old', 'old'), yaml('branch', 'old'), yaml('working', 'working'));
    expect(changes).toMatchObject([
      { note: 'a', origin: 'branch', previousValue: 'old', currentValue: undefined },
      { note: 'a', origin: 'working', previousValue: 'branch', currentValue: 'working' },
      { note: 'b', origin: 'working', previousValue: 'old', currentValue: 'working' },
    ]);
  });

  it('keeps a prior property value whole when it contains the working removal', () => {
    const yaml = (value: string) => `---\na: ${value}\n---\nBody`;
    const { changes } = compare(yaml('foo bar'), yaml('bar'), yaml('now'));
    expect(changes.flatMap(c => c.removed.map(item => [item.text, item.origin]))).toEqual([
      ['foo bar', 'branch'], ['bar', 'working'],
    ]);
  });

  it('marks a block added in the working diff when the merge-base diff calls it changed', () => {
    const { changes, inserted, all, working } = compare('Intro\n\nKeep old', 'Intro', 'Intro\n\nKeep new');
    expect(all.changes[0].kind).toBe('changed');
    expect(working.changes[0].kind).toBe('added');
    expect(inserted).toEqual([['Keep new', 'working']]);
    expect(changes).toMatchObject([{ origin: 'branch', removed: [{ text: 'old' }] }, { kind: 'added', origin: 'working' }]);
  });
});
