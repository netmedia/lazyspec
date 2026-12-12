// Pure helpers of the host link lookup: heading/snippet extraction and name suggestions.
import { describe, it, expect } from 'vitest';
import { firstHeading, firstSnippet, similarity, suggest } from '../src/shared/linkText';

describe('linkInfo helpers', () => {
  it('first heading skips frontmatter and fences', () => {
    expect(firstHeading('---\ntitle: x\n# not\n---\n\n```\n# code\n```\n# Real **title** #\n')).toBe('Real title');
    expect(firstHeading('no heading')).toBeUndefined();
  });
  it('snippet is the first plain paragraph line, ≤160 chars', () => {
    expect(firstSnippet('# T\n\n> quote\n\nSee [the docs](x.md) and `code`.\nmore')).toBe('See the docs and code.');
    expect(firstSnippet('# T\n')).toBeUndefined();
    expect(firstSnippet('a'.repeat(400))!.length).toBeLessThanOrEqual(160);
  });
  it('suggests the closest names, at most 3', () => {
    const pages = ['billing-service', 'onboarding', 'billing', 'roadmap', 'billing-old', 'billing-v2'].map((t) => ({ title: t, detail: `docs/${t}.md`, href: `docs/${t}.md` }));
    const s = suggest('billing-svc', pages);
    expect(s.length).toBeLessThanOrEqual(3);
    expect(s[0].title).toMatch(/^billing/);
    expect(s.some((p) => p.title === 'roadmap')).toBe(false);
    expect(similarity('Billing', 'billing')).toBe(1);
  });
});
