// Balanced label wrapping for editorial diagrams: width is character count here, so only the rules are under test.
import { describe, it, expect } from 'vitest';
import { wrapBalanced } from '../src/webview/preview/mermaidEditorialWrap';

const chars = (line: string) => line.length;
const wrap = (text: string, max: number) => wrapBalanced(text.split(' '), chars, max);

describe('wrapBalanced', () => {
  it('keeps a label that fits on one line', () => {
    expect(wrap('Reason not to build', 30)).toEqual(['Reason not to build']);
  });

  it('breaks after a colon when the lines stay balanced', () => {
    expect(wrap('Process review: First problems to solve', 30)).toEqual(['Process review:', 'First problems to solve']);
  });

  it('balances two lines instead of leaving a short tail', () => {
    expect(wrap('Smaller change, existing tool or another team', 30)).toEqual(['Smaller change, existing', 'tool or another team']);
  });

  it('never leaves a single word as the last line when a better split exists', () => {
    const lines = wrap('Talk to the team about the first small build', 24);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.every((line) => line.includes(' '))).toBe(true);
  });

  it('keeps every line within the width when the words allow it', () => {
    for (const line of wrap('One two three four five six seven eight nine ten', 16)) expect(line.length).toBeLessThanOrEqual(16);
  });

  it('lets one very long word overflow instead of looping', () => {
    expect(wrap('Antidisestablishmentarianism rules', 10).join(' ')).toBe('Antidisestablishmentarianism rules');
  });
});
