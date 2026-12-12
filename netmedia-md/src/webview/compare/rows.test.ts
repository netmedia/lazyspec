// Compare row alignment, shared change details and move identity.
import { describe, expect, it } from 'vitest';
import { buildCompareRows } from './rows';
import { renderRow } from './rowRender';

describe('compare rows', () => {
  it('aligns replacements and creates blank, equal-height counterpart cells for one-sided rows', () => {
    const rows = buildCompareRows('# Title\n\nOld value.\n\nStable.\n\n## Gone\n',
      '# Title\n\nNew value.\n\nStable.\n\nAdded paragraph.\n');
    expect(rows.map(row => row.kind)).toEqual(['equal', 'changed', 'equal', 'removed', 'added']);
    for (const row of rows.filter(row => row.kind === 'removed' || row.kind === 'added')) {
      const rendered = renderRow(row, ['', '']);
      const gap = row.kind === 'removed' ? rendered.modified.row : rendered.original.row;
      expect(gap.classList.contains('md-compare-gap')).toBe(true);
      expect(gap.textContent).toBe('');
      expect(gap.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('keeps both positions of a moved block and one shared change identity', () => {
    const rows = buildCompareRows('First.\n\nMove me.\n\nThird.\n\nFourth.\n',
      'First.\n\nThird.\n\nFourth.\n\nMove me.\n');
    const moved = rows.filter(row => row.kind === 'moved');
    expect(moved).toHaveLength(2);
    expect(moved.map(row => [!!row.original, !!row.modified])).toEqual([[true, false], [false, true]]);
    expect(moved[0].changes[0]).toBe(moved[1].changes[0]);
    expect(moved[0].changes[0].kind).toBe('moved');
  });

  it('uses property, table, code and link/image changes from the shared document diff', () => {
    const base = '---\nstatus: draft\n---\n\n| Key | Value |\n| --- | --- |\n| A | 5 |\n\n```ts\nconst x = 5;\n```\n\n[Docs](old.md)\n\n![Diagram](old.png)\n';
    const current = base.replace('draft', 'review').replace('| A | 5 |', '| A | 8 |\n| B | 9 |')
      .replace('x = 5', 'x = 8').replace('old.md', 'new.md').replace('old.png', 'new.png');
    const rows = buildCompareRows(base, current);
    const changes = rows.flatMap(row => row.changes);
    for (const detail of ['property', 'table', 'code', 'link', 'image']) {
      expect(changes.some(change => change.detail === detail)).toBe(true);
    }
    const rendered = rows.map(row => renderRow(row, ['', '']));
    expect(rendered.some(row => row.original.content.querySelector('mark.md-compare-word-deleted'))).toBe(true);
    expect(rendered.some(row => row.modified.content.querySelector('tr.md-compare-word-added'))).toBe(true);
    expect(rendered.some(row => row.original.content.querySelector('tr.md-compare-table-gap'))).toBe(true);
    expect(rendered.some(row => row.modified.content.textContent?.includes('old.md → new.md'))).toBe(true);
  });
});
