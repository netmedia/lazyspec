// Skip rules of the always-open-in-netmedia.md reopen (shared/alwaysOpen.ts).
import { describe, it, expect } from 'vitest';
import { shouldReopenInWord, ExplicitMarks, type TextTabFacts } from './alwaysOpen';
import { MAX_BYTES } from '../protocol';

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
  it('skips files over MAX_BYTES, keeps the limit itself', () => {
    expect(shouldReopenInWord({ ...base, size: MAX_BYTES + 1 })).toBe(false);
    expect(shouldReopenInWord({ ...base, size: MAX_BYTES })).toBe(true);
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
