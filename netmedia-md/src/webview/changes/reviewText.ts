// Validate review selections and splice exact source ranges shared by the review UI and host.
import type { ChangesReview, ReviewRange } from '../../protocol';

const integer = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

export function isChangesReview(v: unknown): v is ChangesReview {
  return record(v) && v.type === 'changesReview' && (v.action === 'accept' || v.action === 'reject') &&
    integer(v.baseId) && integer(v.sourceHash) && v.sourceHash <= 0xffffffff &&
    (v.ranges === 'all' || Array.isArray(v.ranges) && v.ranges.length > 0 && v.ranges.length <= 65536 &&
      v.ranges.every(r => record(r) && integer(r.from) && integer(r.to) && integer(r.baseFrom) && integer(r.baseTo)));
}

export const lf = (text: string) => text.replace(/\r\n/g, '\n');

export function reviewRanges(selected: ChangesReview['ranges'], base: string, current: string): ReviewRange[] {
  if (selected === 'all') return [{ baseFrom: 0, baseTo: base.length, from: 0, to: current.length }];
  let baseEnd = 0, currentEnd = 0;
  for (const { baseFrom, baseTo, from, to } of selected) {
    if (baseFrom < baseEnd || from < currentEnd || baseTo < baseFrom || to < from ||
        baseTo > base.length || to > current.length) throw new Error('The review range has changed. Select the change again.');
    baseEnd = baseTo;
    currentEnd = to;
  }
  return selected;
}

export function acceptedText(base: string, current: string, ranges: ReviewRange[]): string {
  const parts: string[] = [];
  let end = 0;
  for (const { baseFrom, baseTo, from, to } of ranges) {
    parts.push(base.slice(end, baseFrom), current.slice(from, to));
    end = baseTo;
  }
  parts.push(base.slice(end));
  return parts.join('');
}

/** Map sorted, normalized ranges to native offsets in one pass, including CRLF and EOF. */
export function rejectedEdits(base: string, current: string, ranges: ReviewRange[], eol: string) {
  let offset = 0, native = 0;
  const advance = (to: number) => {
    while (offset < to) {
      if (current.charCodeAt(native) === 13 && current.charCodeAt(native + 1) === 10) native++;
      native++;
      offset++;
    }
    return native;
  };
  return ranges.map(r => ({
    from: advance(r.from), to: advance(r.to), text: base.slice(r.baseFrom, r.baseTo).replace(/\n/g, eol),
  }));
}
