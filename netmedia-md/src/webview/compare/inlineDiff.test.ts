// Regression coverage for exact text and rendered-element highlights.
import { describe, expect, it } from 'vitest';
import { emphasizeChanges } from './inlineDiff';
import { textDiffRanges } from '../changes/words';

function paragraph(text: string): HTMLParagraphElement {
  const block = document.createElement('p');
  block.textContent = text;
  return block;
}

const marked = (block: HTMLElement) => Array.from(block.querySelectorAll('mark'), (mark) => mark.textContent);

describe('rendered inline comparison', () => {
  it('distinguishes a word replacement and a grapheme removed inside a word', () => {
    const before = paragraph('The colour changes Tuesday at noon.');
    const after = paragraph('The color changes Friday at noon.');
    expect(emphasizeChanges(before, after, '', '')).toBe(true);
    const oldText = before.textContent!, newText = after.textContent!;
    const diff = textDiffRanges(oldText, newText);
    expect(marked(before)).toEqual(diff.baseRanges.map(range => oldText.slice(range.from, range.to)));
    expect(marked(after)).toEqual(diff.inserted.map(range => newText.slice(range.from, range.to)));
    expect(before.textContent).toBe('The colour changes Tuesday at noon.');
    expect(after.textContent).toBe('The color changes Friday at noon.');
  });

  it('marks formatting-only changes without changing the markup around them', () => {
    const before = paragraph('Make this clear.');
    const after = paragraph('Make ');
    const strong = document.createElement('strong');
    strong.textContent = 'this';
    after.append(strong, ' clear.');
    emphasizeChanges(before, after, '', '');
    expect(marked(before)).toEqual(['this']);
    expect(marked(strong)).toEqual(['this']);
  });

  it('marks only changed text within a table and an updated checkbox within a task', () => {
    const table = (value: string) => {
      const row = document.createElement('table').insertRow();
      row.insertCell().append(paragraph('Status'));
      row.insertCell().append(paragraph(value));
      return row.closest('table') ?? row;
    };
    const before = table('Open'), after = table('Done');
    emphasizeChanges(before, after, '', '');
    expect(marked(before)).toEqual(['Open']);
    expect(marked(after)).toEqual(['Done']);

    const oldTask = paragraph('Ship it');
    const newTask = paragraph('Ship it');
    for (const [task, checked] of [[oldTask, false], [newTask, true]] as const) {
      const box = document.createElement('input');
      box.type = 'checkbox';
      box.checked = checked;
      task.prepend(box);
    }
    expect(emphasizeChanges(oldTask, newTask, '', '')).toBe(true);
    expect(marked(oldTask)).toEqual([]);
    expect(newTask.querySelector('input')?.classList.contains('md-compare-word-added')).toBe(true);
  });
});
