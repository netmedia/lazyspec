// Verify byte-preserving proposals and source-range arbitration for hand-authored suggestions.
import { expect, it } from 'vitest';
import { suggestionBody, suggestionSections } from './bookmarksSuggestionFile';
import { locateSuggestion, suggestionAt, suggestionEdits } from './bookmarksSuggestionRange';
import type { BookmarkAnchor } from '../protocol';

it('round trips fenced proposals including empty edits, internal fences, CRLF and trailing breaks', () => {
  for (const proposed of ['', 'closing ``` inline\r\n\r\n', '\n## Reason\n\n```sh\necho hi\n```\n']) {
    expect(suggestionSections('\n' + suggestionBody(proposed, 'Reason text') + '\n')).toEqual({ proposed, reason: 'Reason text' });
  }
  expect(suggestionSections('## Proposed\n\nKeep this.\n\n```md\n## Reason\n```\n\n## Reason\n\nThe reason.\n')).toEqual({
    proposed: 'Keep this.\n\n```md\n## Reason\n```', reason: 'The reason.',
  });
});

it('prefers the context-bound stale target over an unchanged duplicate and avoids ambiguous quote-only edits', () => {
  const source = 'One old price. Another old estimate.';
  const quote = suggestionAt(source, 4, 7, 'new', 'Claude')!;
  const changed = 'Top. One changed price. Another old estimate.';
  expect(locateSuggestion(changed, quote)).toEqual({ from: 9, to: 16, stale: true });
  const contextFree = { ...quote, position: undefined, selector: { ...quote.selector, prefix: '', suffix: '' } };
  expect(locateSuggestion(source, contextFree)).toBeUndefined();
});

it('skips overlapping edits after sorting by source position', () => {
  const source = 'A first line.';
  const at = (id: string, from: number, to: number) => ({ id, suggestion: suggestionAt(source, from, to, id, 'Claude') } as BookmarkAnchor);
  expect(suggestionEdits(source, [at('end', 9, 12), at('later', 4, 7), at('earlier', 2, 7)])).toEqual({
    edits: [{ id: 'earlier', from: 2, to: 7, text: 'earlier' }, { id: 'end', from: 9, to: 12, text: 'end' }], stale: 0, overlap: 1,
  });
});
