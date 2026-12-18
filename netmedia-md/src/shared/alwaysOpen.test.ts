// Skip rules of the always-open-in-netmedia.md reopen (shared/alwaysOpen.ts).
import { describe, it, expect } from 'vitest';
import { shouldReopenInWord, isTextReplacement, markdownAssociation, REPLACEMENT_MS, ExplicitMarks, type TextTabFacts } from './alwaysOpen';
import { MAX_BYTES, VIEW_TYPE } from '../protocol';

const base: TextTabFacts = { enabled: true, isPlainText: true, scheme: 'file', path: '/a/b/proposal.md', isDirty: false, explicitText: false };

describe('shouldReopenInWord', () => {
  it('reopens a clean markdown text tab', () => expect(shouldReopenInWord(base)).toBe(true));
  it('accepts .markdown, any case', () => expect(shouldReopenInWord({ ...base, path: '/x/README.MARKDOWN' })).toBe(true));
  it('is off without openByDefault', () => expect(shouldReopenInWord({ ...base, enabled: false })).toBe(false));
  it('skips diffs and other non-text inputs', () => expect(shouldReopenInWord({ ...base, isPlainText: false })).toBe(false));
  it('skips non-file schemes', () => expect(shouldReopenInWord({ ...base, scheme: 'git' })).toBe(false));
  it('skips other extensions', () => expect(shouldReopenInWord({ ...base, path: '/a/b.txt' })).toBe(false));
  it('leaves dirty tabs alone', () => expect(shouldReopenInWord({ ...base, isDirty: true })).toBe(false));
  it('skips Show Source tabs', () => expect(shouldReopenInWord({ ...base, explicitText: true })).toBe(false));
  it('honors the association for the matching Markdown extension', () => {
    const choices = { '*.md': 'default', '*.markdown': 'other.editor' };
    expect(markdownAssociation('/a/b.MD', choices)).toBe('default');
    expect(markdownAssociation('/a/b.Markdown', choices)).toBe('other.editor');
    expect(markdownAssociation('/a/b.markdown', { '*.md': 'default' })).toBeUndefined();
    for (const association of Object.values(choices)) expect(shouldReopenInWord({ ...base, association })).toBe(false);
    expect(shouldReopenInWord({ ...base, association: VIEW_TYPE })).toBe(true);
  });
  it('skips files over MAX_BYTES, keeps the limit itself', () => {
    expect(shouldReopenInWord({ ...base, size: MAX_BYTES + 1 })).toBe(false);
    expect(shouldReopenInWord({ ...base, size: MAX_BYTES })).toBe(true);
  });
});

describe('isTextReplacement', () => {
  it('accepts a pinned replacement in one event or in either event order', () => {
    for (const closedAt of [200, 200 + REPLACEMENT_MS, 200 - REPLACEMENT_MS]) {
      expect(isTextReplacement(200, closedAt, false, true, true, false)).toBe(true);
    }
  });
  it('requires a recent close for the same URI and group, and a pinned text tab', () => {
    expect(isTextReplacement(200, 200 + REPLACEMENT_MS + 1, false, true, true, false)).toBe(false);
    expect(isTextReplacement(200, 200, false, false, true, false)).toBe(false);
    expect(isTextReplacement(200, 200, false, true, false, false)).toBe(false);
    expect(isTextReplacement(200, 200, true, true, true, false)).toBe(false);
    expect(isTextReplacement(200, 200, false, true, true, true)).toBe(false);
  });
});

describe('ExplicitMarks', () => {
  it('keeps the mark while a text tab remains, clears at the last close', () => {
    const m = new ExplicitMarks();
    m.mark('file:///a.md');
    m.closed('file:///a.md', 1);
    expect(m.has('file:///a.md')).toBe(true);
    m.closed('file:///a.md', 0);
    expect(m.has('file:///a.md')).toBe(false);
  });
});
