// GitHub's heading anchor algorithm (github-slugger): the single shared helper for the outline, `/toc` and in-doc links.

/** One heading text → its base slug: lowercase, drop punctuation except `-` and `_`, spaces → `-`. */
export function slugify(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '')
    .replace(/ /g, '-');
}

export function anchorSlug(href: string): string {
  const fragment = href.slice(1);
  try { return decodeURIComponent(fragment).toLowerCase(); } catch { return fragment.toLowerCase(); }
}

/** Slugs for headings in document order; repeats get `-1`, `-2`, … like GitHub (github-slugger's occurrence counting). */
export function createSlugger() {
  const seen = new Map<string, number>();
  return (t: string) => {
    const base = slugify(t);
    let slug = base;
    let n = seen.get(base) ?? 0;
    while (seen.has(slug)) slug = `${base}-${++n}`;
    seen.set(base, n);
    seen.set(slug, 0);
    return slug;
  };
}

export function slugs(texts: string[]): string[] {
  return texts.map(createSlugger());
}
