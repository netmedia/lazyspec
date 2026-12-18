// Regression coverage for track changes, including source lines and live editor coordinates.
import { describe, expect, it, vi } from 'vitest';
import { getSchema } from '@tiptap/core';
import { extensions } from '../markdown/schema';
import { parse, splitFrontmatter } from '../markdown/markdown';
import * as markdown from '../markdown/markdown';
import { matchRef, setRefDefs } from '../markdown/nodes/links';
import { computeChanges } from './diff';

function diff(base: string, current: string) {
  const doc = getSchema(extensions()).nodeFromJSON(parse(splitFrontmatter(current.replace(/\r\n/g, '\n')).body));
  const result = computeChanges(doc, base, current);
  const inserted = result.changes.flatMap((c) => c.inserted.map(({ from, to }) => doc.textBetween(from, to)));
  return { ...result, doc, inserted };
}

describe('computeChanges', () => {
  it('reuses alternating comparison texts and restores live reference definitions on every path', () => {
    const body = (target: string) => `[link][ref]\n\n[ref]: /${target}`;
    const current = body('current');
    const doc = markdown.docFromJSON(parse(current));
    const parsing = vi.spyOn(markdown, 'parse');
    try {
      for (const target of ['merge-base', 'head', 'merge-base', 'head']) {
        setRefDefs(body('other'));
        computeChanges(doc, body(target), current);
        expect(matchRef('[ref]')?.def.href).toBe('/current');
      }
      expect(parsing.mock.calls.map(([text]) => text)).toEqual([body('merge-base'), body('head')]);
      setRefDefs(body('other'));
      computeChanges(doc, current, current);
      expect(matchRef('[ref]')?.def.href).toBe('/current');
    } finally { parsing.mockRestore(); }
  });

  it('changes status and adds reviewers outside the document', () => {
    const base = '---\nstatus: draft\n---\n\nIntro.';
    const current = '---\nstatus: review\nreviewers:\n  - Ana\n  - Ivo\n---\n\nIntro.';
    const { changes, counts } = diff(base, current);
    expect(counts).toEqual({ added: 1, removed: 0, changed: 1, moved: 0 });
    expect(changes[0]).toMatchObject({ kind: 'changed', detail: 'property', note: 'status',
      from: 0, removed: [{ at: 0, text: 'draft' }], lines: { from: 2, to: 2 } });
    expect(changes[1]).toMatchObject({ kind: 'added', detail: 'property', note: 'reviewers', lines: { from: 3, to: 5 } });
  });

  it('rewords a paragraph using Unicode word ranges across marks', () => {
    const { changes, inserted, doc } = diff('Use **stari** način.', 'Use **novi** način.');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'changed', detail: 'text', removed: [{ at: 5, text: 'star' }] });
    expect(inserted).toEqual(['nov']);
    expect(changes[0].inserted).toEqual([{ from: 5, to: 8 }]);
    expect(doc.textBetween(8, 9)).toBe('i'); // Unchanged suffix remains outside the highlight.
  });

  it('adds a paragraph at the correct source and document position after frontmatter', () => {
    const base = '---\nstatus: draft\n---\n\nIntro.';
    const { changes, inserted, doc } = diff(base, base + '\n\nNew paragraph.');
    expect(changes[0]).toMatchObject({ id: 1, kind: 'added', lines: { from: 7, to: 7 } });
    expect(inserted).toEqual(['New paragraph.']);
    expect(doc.nodeAt(changes[0].from)?.textContent).toBe('New paragraph.');
  });

  it('anchors a removed Rollout section before the next surviving heading', () => {
    const { changes, doc } = diff('# Plan\n\n## Rollout\n\nDeploy gradually.\n\n## Limits', '# Plan\n\n## Limits');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'removed', blockCount: 2, removedMarkdown: '## Rollout\n\nDeploy gradually.', baseLines: { from: 3, to: 5 } });
    for (const change of changes) {
      expect(change.from).toBe(change.to);
      expect(doc.nodeAt(change.from)?.textContent).toBe('Limits');
    }
  });

  it('extends the Limits heading', () => {
    const { changes, inserted } = diff('## Limits', '## Limits and timeouts');
    expect(changes[0]).toMatchObject({ detail: 'heading', kind: 'changed' });
    expect(inserted.join('').trim()).toBe('and timeouts');
  });

  it('changes a table cell and adds a row', () => {
    const header = '| Name | Value |\n| --- | --- |\n';
    const { changes, inserted } = diff(header + '| Retries | 5 |', header + '| Retries | 8 |\n| Timeout | 10 |');
    expect(changes).toHaveLength(2);
    expect(changes[0]).toMatchObject({ kind: 'changed', detail: 'table', removed: [{ text: '5' }], lines: { from: 3, to: 3 } });
    expect(changes[1]).toMatchObject({ kind: 'added', detail: 'table', lines: { from: 4, to: 4 } });
    expect(inserted).toEqual(['8', 'Timeout', '10']);
  });

  it('removes a table row with its original markdown and line', () => {
    const header = '| Name | Value |\n| --- | --- |\n';
    const { changes } = diff(header + '| Retries | 5 |\n| Timeout | 10 |', header + '| Timeout | 10 |');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'removed', detail: 'table',
      removedMarkdown: '| Retries | 5 |', baseLines: { from: 3, to: 3 } });
  });

  it('changes an item without highlighting its unchanged siblings', () => {
    const { changes, inserted, doc } = diff('- First\n- Old text\n- Third', '- First\n- New text\n- Third');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'changed', detail: 'list', removed: [{ text: 'Old' }] });
    expect(inserted).toEqual(['New']);
    expect(doc.nodeAt(changes[0].from)?.textContent).toBe('New text');
  });

  it('diffs code by whole lines', () => {
    const { changes, inserted } = diff('~~~js\nlet x = 5;\nreturn x;\n~~~', '~~~js\nlet x = 8;\nreturn x;\n~~~');
    expect(changes[0]).toMatchObject({ kind: 'changed', detail: 'code', removed: [{ text: 'let x = 5;\n' }] });
    expect(inserted).toEqual(['let x = 8;\n']);
  });

  it('recognizes an item moved from second to fourth', () => {
    const { changes, doc, counts } = diff('1. First\n2. Second\n3. Third\n4. Fourth', '1. First\n2. Third\n3. Fourth\n4. Second');
    expect(counts).toEqual({ added: 0, removed: 0, changed: 0, moved: 1 });
    expect(changes[0]).toMatchObject({ kind: 'moved', detail: 'list', lines: { from: 4, to: 4 }, baseLines: { from: 2, to: 2 } });
    expect(doc.nodeAt(changes[0].from)?.textContent).toBe('Second');
    expect(doc.nodeAt(changes[0].movedFrom ?? -1)?.textContent).toBe('Third');
  });

  it('recognizes a moved top-level block', () => {
    const { changes, doc } = diff('One\n\nTwo\n\nThree\n\nFour', 'One\n\nThree\n\nFour\n\nTwo');
    expect(changes).toHaveLength(1);
    expect(changes[0].kind).toBe('moved');
    expect(doc.nodeAt(changes[0].from)?.textContent).toBe('Two');
  });

  it('reports a link destination change with the original href', () => {
    const { changes, inserted } = diff('See [docs](old.md).', 'See [docs](new.md).');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'changed', detail: 'link', note: 'old.md' });
    expect(inserted).toEqual(['docs']);
  });

  it('reports an image replacement with the original src', () => {
    const { changes, doc } = diff('![Diagram](old.png)', '![Diagram](new.png)');
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ kind: 'changed', detail: 'image', note: 'old.png' });
    expect(doc.nodeAt(changes[0].from)?.attrs.src).toBe('new.png');
  });

  it('removes a final paragraph at the end of the document', () => {
    const { changes, doc } = diff('Keep.\n\nRemove me.', 'Keep.');
    expect(changes[0]).toMatchObject({ kind: 'removed', from: doc.content.size, to: doc.content.size,
      removedMarkdown: 'Remove me.', baseLines: { from: 3, to: 3 } });
  });

  it('reports no changes for identical text or CRLF versus LF', () => {
    const md = '---\nstatus: draft\n---\n\n# Title\n\nBody.';
    expect(diff(md, md).changes).toEqual([]);
    expect(diff(md.replace(/\n/g, '\r\n'), md).changes).toEqual([]);
  });
});

describe('mixed document review', () => {
  const base = [
    '---\nstatus: draft\n---', '# Retry policy',
    'Failed jobs are retried every 5 minutes until they succeed.', '## Limits',
    '| Setting | Value |\n|---|---|\n| Max retries | 5 |\n| Timeout | 30 s |',
    '```ts\nconst max = 5;\nconst delay = 300;\nretry(job, max, delay);\n```',
    '1. Collect failures\n2. Notify owner\n3. Open ticket\n4. Close ticket',
    'See the [runbook](https://old.example.com) for details.',
    '![diagram](img/old.png)', '## Rollout', 'Roll out gradually.', 'Final note.'
  ].join('\n\n');
  const current = [
    '---\nstatus: review\n---', '# Retry policy',
    'Failed jobs are retried with exponential backoff until they succeed.',
    'A new paragraph explains jitter.', '## Limits and timeouts',
    '| Setting | Value |\n|---|---|\n| Max retries | 8 |\n| Timeout | 30 s |\n| Jitter | 10% |',
    '```ts\nconst max = 8;\nconst delay = 60;\nconst cap = 1800;\nretry(job, max, delay, cap);\n```',
    '1. Collect failures\n2. Open ticket\n3. Close ticket\n4. Notify owner',
    'See the [runbook](https://new.example.com) for details.',
    '![diagram](img/new.png)'
  ].join('\n\n');

  it('pairs like blocks around insertions and anchors word, heading, cell, line and move changes', () => {
    const { changes, doc, counts } = diff(base, current);
    const find = (detail: string, kind = 'changed') => changes.find(c => c.detail === detail && c.kind === kind)!;
    const text = (c: typeof changes[number]) => doc.textBetween(c.from, c.to, ' ');
    const inserts = (c: typeof changes[number]) => c.inserted.map(r => doc.textBetween(r.from, r.to)).join('');
    const paragraph = find('text');
    expect(text(paragraph)).toBe('Failed jobs are retried with exponential backoff until they succeed.');
    expect(inserts(paragraph)).toBe('with exponential backoff');
    expect(paragraph.removed[0].text).toBe('every 5 minutes');
    expect(doc.textBetween(paragraph.removed[0].at, paragraph.removed[0].at + 4)).toBe('with');
    expect(text(find('text', 'added'))).toBe('A new paragraph explains jitter.');
    expect(inserts(find('heading'))).toBe('and timeouts');
    const cell = find('table');
    expect(text(cell)).toBe('8');
    expect(inserts(cell)).toBe('8');
    expect(cell.removed[0].text).toBe('5');
    expect(text(find('table', 'added'))).toBe('Jitter 10%');
    const code = find('code');
    expect(code.inserted.map(r => doc.textBetween(r.from, r.to))).toEqual([
      'const max = 8;\n', 'const delay = 60;\n', 'const cap = 1800;\n', 'retry(job, max, delay, cap);'
    ]);
    expect(code.removed.map(r => r.text)).toEqual(['const max = 5;\n', 'const delay = 300;\n', 'retry(job, max, delay);']);
    const moved = find('list', 'moved');
    expect(counts.moved).toBe(1);
    expect(text(moved)).toBe('Notify owner');
    expect(doc.textBetween(moved.movedFrom!, moved.movedFrom! + doc.nodeAt(moved.movedFrom!)!.nodeSize)).toBe('Open ticket');
    const link = find('link');
    expect(text(link)).toBe('runbook');
    expect(link).toMatchObject({ previousValue: 'https://old.example.com', currentValue: 'https://new.example.com' });
    const image = find('image');
    expect(doc.textBetween(image.from, image.to, '', 'image')).toBe('image');
    expect(image).toMatchObject({ previousValue: 'img/old.png', currentValue: 'img/new.png' });
    expect(find('property')).toMatchObject({ from: 0, to: 0, previousValue: 'draft', currentValue: 'review' });
    expect(doc.textBetween(0, 0)).toBe('');
    const rollout = find('heading', 'removed');
    expect(rollout).toMatchObject({ from: doc.content.size, to: doc.content.size, blockCount: 2,
      removedMarkdown: '## Rollout\n\nRoll out gradually.' });
    expect(doc.textBetween(rollout.from, rollout.to)).toBe('');
    expect(find('text', 'removed').removedMarkdown).toBe('Final note.');
  });

  it('preserves structural deleted nodes directly before the next surviving block', () => {
    const blocks = ['| Key | Value |\n| --- | --- |\n| A | 5 |', '- One\n- Two', '```js\nlet x = 1;\n```'];
    const { changes, doc } = diff(['Intro', ...blocks, 'Tail'].join('\n\n'), 'Intro\n\nTail');
    expect(changes.map(c => c.removedNodes?.[0].type)).toEqual(['table', 'bulletList', 'codeBlock']);
    for (const change of changes) {
      expect(change.from).toBe(change.to);
      expect(doc.textBetween(change.from, change.from + doc.nodeAt(change.from)!.nodeSize)).toBe('Tail');
    }
  });
});
