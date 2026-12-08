// Minimal Unicode word diff and ProseMirror mark-coordinate regressions.
import { describe, expect, it } from 'vitest';
import { docFromJSON, parse } from '../markdown/markdown';
import { computeChanges } from './diff';
import { textDiff, textDiffRanges } from './words';

function diff(before: string, after: string) {
  const doc = docFromJSON(parse(after));
  const { changes, counts } = computeChanges(doc, before, after);
  expect(counts.changed).toBe(1);
  expect(changes).toHaveLength(1);
  return {
    removed: changes[0].removed,
    inserted: changes[0].inserted.map(range => doc.textBetween(range.from, range.to)),
    ranges: changes[0].inserted,
    text: doc.textContent,
  };
}

describe('textDiff', () => {
  it('does not strike unchanged Croatian words, quotes or parentheses', () => {
    const before = 'Provjeriti izvještaje (opcija "pregledi u backofficeu") i upiti u bazi podataka trebaju biti dostupni svim članovima tima.';
    const after = before.replace('") i upiti', '"), upiti');
    const result = diff(before, after);
    const at = after.indexOf(',') + 1;
    expect(result.removed).toEqual([{ at, text: ' i' }]);
    expect(result.inserted).toEqual([',']);
    expect(result.ranges).toEqual([{ from: at, to: at + 1 }]);
  });

  it('keeps P25 unchanged and inserts only the new Croatian text across marks', () => {
    const before = 'Plan uključuje evidenciju pregleda, **P25** i završnu provjeru računa prije objave.';
    const addition = '), prijava Google i Facebook računom (add-external-sign-in, provjera korisnika)';
    const after = before.replace('**P25**', '**P25**' + addition.replace('add-external-sign-in', '`add-external-sign-in`'));
    const result = diff(before, after);
    const at = result.text.indexOf('P25') + 'P25'.length + 1;
    expect(result.removed).toEqual([]);
    expect(result.inserted).toEqual([addition]);
    expect(result.ranges).toEqual([{ from: at, to: at + addition.length }]);
  });

  it('trims common letters from a replaced word without marking its inline code prefix', () => {
    const before = 'Otvori `račun123` i pročitaj **završni izvještaj**.';
    const after = before.replace('123', '456');
    const at = 'Otvori račun'.length + 1;
    const result = diff(before, after);
    expect(result.removed).toEqual([{ at, text: '123' }]);
    expect(result.inserted).toEqual(['456']);
    expect(result.ranges).toEqual([{ from: at, to: at + 3 }]);
  });

  it('merges edits across only spaces or a short token, not longer unchanged words', () => {
    const before = 'Početak stari i prvi, zatim nepromijenjeni tekst stari prvi kraj.';
    const after = 'Početak novi i drugi, zatim nepromijenjeni tekst novi drugi kraj.';
    const result = textDiff(before, after, 0);
    // The common ending of prvi/drugi (i) remains outside each replaced run.
    expect(result.removed.map(run => run.text)).toEqual(['stari i prv', 'stari prv']);
    expect(result.inserted.map(run => after.slice(run.from, run.to))).toEqual(['novi i drug', 'novi drug']);
  });

  it('shows a substantially rewritten block as one replacement', () => {
    const before = 'Prva dugačka rečenica. Kraj.';
    const after = 'Potpuno drugačiji sadržaj. Kraj.';
    expect(textDiff(before, after, 1)).toEqual({
      inserted: [{ from: 1, to: 1 + after.length }], removed: [{ at: 1, text: before }],
    });
  });

  it('projects identical minimal runs onto both revisions, including code lines', () => {
    for (const lines of [false, true]) {
      const before = 'Retry 5 times;\nKeep this line.\n', after = 'Retry 8 times;\nKeep this line.\n';
      const { baseRanges, ...diff } = textDiffRanges(before, after, 0, lines);
      expect(diff).toEqual(textDiff(before, after, 0, lines));
      expect(baseRanges.map(range => before.slice(range.from, range.to))).toEqual(diff.removed.map(run => run.text));
    }
  });

  it('keeps edge spaces of inserted and removed runs on the unchanged side', () => {
    const before = 'Upute su na hrvatskom i tekstove mijenja tim.';
    const after = 'Upute su na hrvatskom i engleskom, neovisno o jeziku, a tekstove mijenja Netmedia na zahtjev tim.';
    const { baseRanges, inserted, removed } = textDiffRanges(before, after);
    const added = inserted.map(range => after.slice(range.from, range.to));
    expect(added.length).toBeGreaterThan(0);
    for (const text of [...added, ...baseRanges.map(range => before.slice(range.from, range.to))])
      expect(text).toBe(text.trim());
    expect(removed).toEqual([]);
    const pure = textDiffRanges('Jedan dva.', 'Jedan novi dva.');
    expect(pure.inserted.map(range => 'Jedan novi dva.'.slice(range.from, range.to))).toEqual(['novi']);
    const gone = textDiffRanges('Jedan stari dva.', 'Jedan dva.');
    expect(gone.baseRanges.map(range => 'Jedan stari dva.'.slice(range.from, range.to))).toEqual(['stari']);
    expect(gone.removed).toEqual([{ at: 5, text: ' stari' }]);
  });

  it('does not split a Unicode surrogate pair at trimmed edges', () => {
    const before = 'Isti tekst 😀 na kraju.';
    const after = 'Isti tekst 😁 na kraju.';
    const at = before.indexOf('😀');
    expect(textDiff(before, after, 0)).toEqual({
      inserted: [{ from: at, to: at + 2 }], removed: [{ at, text: '😀' }],
    });
  });
});
