// Link box ranking: markdown pages first at equal match, images first for an image box, headings for "#", nothing for URLs.
import { describe, expect, it } from 'vitest';
import type { LinkTarget } from '../src/protocol';
import { suggestLinks } from '../src/webview/menus/linkSuggest';

const T: LinkTarget[] = [
  { kind: 'file', title: 'roadmap.pdf', detail: 'docs/roadmap.pdf', href: 'docs/roadmap.pdf' },
  { kind: 'image', title: 'roadmap.png', detail: 'assets/roadmap.png', href: 'assets/roadmap.png' },
  { kind: 'page', title: 'roadmap', detail: 'plans/roadmap.md', href: 'plans/roadmap.md' },
  { kind: 'page', title: 'roadmap', detail: '../archive/2024/roadmap.md', href: '../archive/2024/roadmap.md' },
  { kind: 'page', title: 'billing-service', detail: 'docs/billing-service.md', href: 'docs/billing-service.md' },
];
const H = [{ text: 'Goals', slug: 'goals', level: 2 }, { text: 'Milestones', slug: 'milestones', level: 2 }];

describe('suggestLinks', () => {
  it('ranks markdown pages above images and other files at the same match, nearest page first', () => {
    expect(suggestLinks('road', T, H).map((s) => s.href)).toEqual(['plans/roadmap.md', '../archive/2024/roadmap.md', 'assets/roadmap.png', 'docs/roadmap.pdf']);
  });
  it('a better match beats the kind order', () => {
    expect(suggestLinks('bill', T, H)[0].href).toBe('docs/billing-service.md');
    expect(suggestLinks('roadmap.pdf', T, H)[0].href).toBe('docs/roadmap.pdf');
  });
  it('puts images first in an image box', () => {
    expect(suggestLinks('road', T, H, 'image')[0].kind).toBe('image');
  });
  it('matches a typed path against the workspace path', () => {
    expect(suggestLinks('docs/bil', T, H).map((s) => s.href)).toEqual(['docs/billing-service.md']);
  });
  it('offers this page\'s headings for "#"', () => {
    expect(suggestLinks('#', T, H).map((s) => s.href)).toEqual(['#goals', '#milestones']);
    expect(suggestLinks('#mile', T, H).map((s) => s.href)).toEqual(['#milestones']);
  });
  it('offers nothing while a URL is typed', () => {
    for (const q of ['https://ex', 'mailto:a@b', '//cdn']) expect(suggestLinks(q, T, H)).toEqual([]);
  });
  it('with nothing typed: pages first, nearest first, limited', () => {
    const s = suggestLinks('', T, H, 'page', 3);
    expect(s).toHaveLength(3);
    expect(s.map((x) => x.kind)).toEqual(['page', 'page', 'page']);
    expect(s[0].href).toBe('docs/billing-service.md');
  });
});
