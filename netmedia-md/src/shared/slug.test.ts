// Tests for the GitHub heading slug algorithm (shared/slug.ts).
import { describe, it, expect } from 'vitest';
import { slugify, slugs } from './slug';

describe('slugify', () => {
  it('lowercases, strips punctuation, spaces to dashes', () => {
    expect(slugify('Hello, World!')).toBe('hello-world');
    expect(slugify('Q4 Platform Plan')).toBe('q4-platform-plan');
    expect(slugify('snake_case & kebab-case')).toBe('snake_case--kebab-case');
    expect(slugify('Čežnja za Šibenikom')).toBe('čežnja-za-šibenikom');
    expect(slugify('Budget (€) 2026?')).toBe('budget--2026');
  });
});

describe('slugs', () => {
  it('dedupes with -1, -2', () => {
    expect(slugs(['A', 'B', 'A', 'A', 'B'])).toEqual(['a', 'b', 'a-1', 'a-2', 'b-1']);
  });
  it('does not collide with a literal heading named like a suffix', () => {
    expect(slugs(['A', 'A', 'A 1'])).toEqual(['a', 'a-1', 'a-1-1']);
  });
});
