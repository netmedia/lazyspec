// Round-trip corpus: every fixture in test/fixtures is idempotent, lossless and frontmatter-exact, plus semantic checks.
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Transform } from '@tiptap/pm/transform';
import type { Node as PMNode } from '@tiptap/pm/model';
import { docFromJSON, parse, serializeBlocks, splitFrontmatter, toMarkdown } from '../src/webview/markdown/markdown';

const dir = join(__dirname, 'fixtures');
const fixtures = readdirSync(dir)
  .filter((f) => f.endsWith('.md') && f !== 'smoke.md')
  .sort()
  .map((f) => ({ name: f, text: readFileSync(join(dir, f), 'utf8') }));

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", copy: '©', nbsp: ' ' };

/**
 * Visible-word extractor. A "word" is a run of letters/digits (unicode-aware) of 2+ chars, or an emoji.
 * Punctuation, markdown syntax, escapes and bullet/rule/heading style are therefore ignored, so legitimate
 * normalisation (`*`->`-`, `___`->`---`, setext->ATX, `<url>`->`[url](url)`, `\_` escapes) never false-fails.
 * What DOES count: HTML tag/attr names, URLs (as alphanumeric fragments), image src, code, table cells,
 * footnote text, math, frontmatter values.
 * Dropped on purpose (not content, legitimately rewritten): reference-link labels and footnote labels.
 */
export function words(md: string): Set<string> {
  let s = md
    .replace(/\r/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return String.fromCodePoint(n);
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/^ {0,3}\[(?!\^)[^\]]+\]:[ \t]*/gm, '') // link reference definition label
    .replace(/\]\[[^\]]*\]/g, ']') // [text][label] -> [text]
    .replace(/\[\^[^\]]*\]/g, ' '); // footnote labels (may be renumbered)
  const out = new Set<string>();
  for (const m of s.matchAll(/[\p{L}\p{N}]{2,}|\p{Extended_Pictographic}/gu)) out.add(m[0]);
  return out;
}

function missing(src: string, out: string): string[] {
  const o = words(out);
  return [...words(src)].filter((w) => !o.has(w));
}

describe('words() extractor sanity', () => {
  it('ignores syntax, keeps content', () => {
    const w = words('* **Bold** ___ [x][r]\n\n[r]: https://a.example/b_c\n<kbd>Ctrl</kbd> čćšđž 🎉');
    expect([...w].sort()).toEqual(['Bold', 'Ctrl', 'https', 'a', 'example', 'kbd', 'čćšđž', '🎉'].filter((x) => x.length > 1 || x === '🎉').sort());
  });
  it('catches a dropped token', () => {
    expect(missing('hello <kbd>x</kbd> world', 'hello world')).toEqual(['kbd']);
  });
});

describe.each(fixtures)('fixture $name', ({ name, text }) => {
  const run = () => toMarkdown(text);

  it('does not throw', () => {
    expect(run).not.toThrow();
  });

  it('is idempotent', () => {
    const once = run();
    expect(toMarkdown(once)).toBe(once);
  });

  it('loses no visible words', () => {
    const lost = missing(text, run());
    expect(lost, `LOST ${lost.length} word(s) in ${name}: ${lost.slice(0, 30).join(' ')}`).toEqual([]);
  });

  it('keeps frontmatter byte-exact', () => {
    expect(splitFrontmatter(run()).frontmatter).toBe(splitFrontmatter(text).frontmatter);
  });
});

const fx = (n: string) => fixtures.find((f) => f.name.startsWith(n))!.text;

describe('semantic checks', () => {
  it('every fixture parses to a schema-valid document (no stray inline nodes at block level)', async () => {
    const { Editor } = await import('@tiptap/core');
    const { parse, splitFrontmatter } = await import('../src/webview/markdown/markdown');
    const { extensions } = await import('../src/webview/markdown/schema');
    const ed = new Editor({ element: null as any, extensions: extensions(), content: '' });
    for (const f of fixtures) {
      const json = parse(splitFrontmatter(f.text).body);
      if (!json.content?.length) continue; // empty body: the editor fills it with one empty paragraph itself
      expect(() => ed.schema.nodeFromJSON(json).check(), f.name).not.toThrow();
    }
    expect(() => ed.schema.nodeFromJSON(parse('Before\n\n![img](a.png "t")\n\nAfter\n')).check()).not.toThrow();
  });

  it('reference links keep their form and every definition (used or not) survives', () => {
    const out = toMarkdown(fx('31-'));
    for (const lit of [
      '[design doc][design]', '[Roadmap][]', '[faq]', '![Logo][logo]', '[normal link](https://example.com)',
      '[design]: https://example.com/design.md "Design document"', '[roadmap]: <https://example.com/road map>',
      '[FAQ]: https://example.com/faq', '[logo]: ./assets/logo.png', "[unused]: https://example.com/unused 'Nobody links here'",
    ]) expect(out, lit).toContain(lit);
  });

  it('adjacent numbered lists that restart stay separate lists with their own numbering', () => {
    const out = toMarkdown(fx('31-'));
    expect(out).toMatch(/^3\. third\n4\. fourth\n\n1\) restart one\n2\) restart two$/m);
  });

  it('inline math, entities, single tildes, spaced link targets and ordered tasks survive verbatim', () => {
    const out = toMarkdown(fx('30-'));
    for (const lit of [
      '$x_1 + y_2$', '$\\alpha_{i}$', '$$x_1 + x_2$$', '$5 and $10', '$HOME/bin',
      '&copy; &nbsp; &#169; &#x00A9; &amp; &lt;tag&gt;', 'H~2~O', '~~this~~', '~/path',
      '[report](<https://example.com/a b.pdf> "Q4 report")', 'snake_case_name', '1. [ ] ordered task', '2. [x] done ordered task',
    ]) expect(out, lit).toContain(lit);
    expect(out).not.toMatch(/snake\\_case/);
  });

  it('backslash escapes inside code spans, fences and raw HTML are kept verbatim', () => {
    const out = toMarkdown(fx('29-'));
    expect(out).toContain('`\\[^1\\]`');
    expect(out).toContain('`\\[!NOTE\\]`');
    expect(out).toContain('\\[^2\\] in a fence');
    expect(out).toContain('<div>\\[^3\\] in raw html</div>');
  });

  it('GFM table stays a table with a delimiter row', () => {
    const out = toMarkdown(fx('12-'));
    expect(out).toMatch(/^\|?\s*:?-{3,}:?\s*\|/m);
    expect(out.match(/^\|.*\|\s*$/gm)!.length).toBeGreaterThanOrEqual(10);
  });

  it('table alignment survives', () => {
    const delim = toMarkdown(fx('12-')).split('\n').find((l) => /^\|?\s*:-{1,}/.test(l))!;
    expect(delim).toMatch(/:-+/);
    expect(delim).toMatch(/:-+:/);
    expect(delim).toMatch(/-+:\s*\|?\s*$/);
  });

  it('escaped pipe in a table cell stays escaped', () => {
    expect(toMarkdown(fx('12-'))).toMatch(/escaped \\\| pipe/);
  });

  it('task list stays - [ ] / - [x]', () => {
    const out = toMarkdown(fx('07-'));
    expect(out).toMatch(/^\s*- \[ \] Unchecked task/m);
    expect(out).toMatch(/^\s*- \[x\] Checked task/m);
    expect(out).toMatch(/^\s+- \[x\] Nested done/m);
  });

  it('code fence language preserved', () => {
    const out = toMarkdown(fx('10-'));
    for (const lang of ['js', 'python', 'bash', 'json']) expect(out).toMatch(new RegExp('^\\s*(```|~~~)' + lang + '\\s*$', 'm'));
  });

  it('code content verbatim', () => {
    const out = toMarkdown(fx('10-'));
    expect(out).toContain('console.log(`Hello, ${name}!`);');
    expect(out).toContain('  keeps   spacing');
  });

  it('GitHub alert marker preserved', () => {
    const out = toMarkdown(fx('09-'));
    for (const k of ['NOTE', 'WARNING', 'TIP', 'IMPORTANT', 'CAUTION']) expect(out).toContain(`[!${k}]`);
  });

  it('ordered list start number preserved', () => {
    expect(toMarkdown(fx('06-'))).toMatch(/^3\. Starts at three/m);
  });

  it('math delimiters preserved', () => {
    const out = toMarkdown(fx('17-'));
    expect(out).toContain('$x^2 + y^2 = z^2$');
    expect(out).toMatch(/^\$\$\s*$/m);
  });

  it('empty and whitespace-only input do not grow into content', () => {
    expect(toMarkdown('').trim()).toBe('');
    expect(toMarkdown(fx('21-')).trim()).toBe('');
  });

  it('frontmatter-only file keeps frontmatter', () => {
    expect(toMarkdown(fx('19-')).startsWith(fx('19-'))).toBe(true);
  });

  for (const n of ['24-', '25-']) {
    it(`CRLF input (${n}) produces no mixed line endings`, () => {
      const out = toMarkdown(fx(n));
      const crlf = (out.match(/\r\n/g) ?? []).length;
      const lf = (out.match(/\n/g) ?? []).length;
      expect(lf - crlf, `bare LF count with ${crlf} CRLF`).toBe(0);
    });
  }

  // Folded in from the former src/webview/__check__.test.ts: a mixed sample and small edge cases.
  it('mixed sample is idempotent and keeps every construct', () => {
    const sample = `---\ntitle: Hello\ntags: [a, b]\n---\n\n# Heading one\n\nSome **bold**, *italic*, ~~strike~~, \`code\` and a [link](https://example.com) with footnote ref[^1].\n\n## Lists\n\n- one\n  - nested\n    - deeper\n- two\n\n1. first\n2. second\n\n- [ ] todo\n- [x] done\n\n> quote line\n> second\n\n> [!NOTE]\n> A callout\n\n| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n\n\`\`\`ts\nconst x = 1;\n\`\`\`\n\n![alt](img/a.png)\n\n---\n\n<div class="x">\n  <b>raw html</b>\n</div>\n\n$$\nE = mc^2\n$$\n\n[^1]: The footnote text\n    continued here.\n\nFinal paragraph.\n`;
    const once = toMarkdown(sample);
    expect(toMarkdown(once)).toBe(once);
    expect(splitFrontmatter(once).frontmatter).toBe(splitFrontmatter(sample).frontmatter);
    for (const w of ['raw html', 'E = mc^2', 'footnote text', 'continued here', '[!NOTE]', '[^1]', 'todo', 'deeper', '~~strike~~', 'const x = 1;', 'img/a.png'])
      expect(once, w).toContain(w);
  });

  it('small edge cases are idempotent and lossless', () => {
    for (const x of ['', '\n', 'plain', '- a\n\n- b\n', '1. a\n   - b\n', '<!-- c -->\n\ntext\n', 'a  \nb\n', '| x |\n|---|\n| y |\n\n| z |\n|---|\n| w |\n', '- [ ] a\n- b\n', '***bi***\n', '    indented code\n', '[^a]: def\n\n[^b]: def2\n\ntext[^a]\n', '<details>\n<summary>S</summary>\n\nBody\n\n</details>\n']) {
      const o = toMarkdown(x);
      expect(toMarkdown(o), JSON.stringify(x)).toBe(o);
      for (const w of x.match(/[A-Za-z0-9]{2,}/g) ?? []) expect(o).toContain(w);
    }
  });

  it('every fixture dir file is picked up (>= 25)', () => {
    expect(fixtures.length).toBeGreaterThanOrEqual(25);
  });
});

/** A changed copy of a top-level node: 'zz' added at the start of its first textblock (itself unchanged if it has none). */
function edit(node: PMNode): PMNode {
  const zz = node.type.schema.text('zz');
  if (node.isTextblock) return node.copy(node.content.addToStart(zz));
  let at = -1;
  node.descendants((n, p) => {
    if (at >= 0) return false;
    if (n.isTextblock) { at = p + 1; return false; }
    return true;
  });
  return at < 0 ? node : new Transform(node).insert(at, zz).doc;
}

describe('incremental serialization (block cache) equals the full path', () => {
  it.each(fixtures)('$name: unchanged, after editing each block, after deleting each block', ({ text }) => {
    const doc = docFromJSON(parse(splitFrontmatter(text).body.replace(/\r\n/g, '\n')));
    const full = serializeBlocks(doc, false);
    expect(serializeBlocks(doc)).toEqual(full); // fills the cache
    expect(serializeBlocks(doc)).toEqual(full); // served from it
    doc.forEach((child, off, i) => {
      // Fragment edits keep every other child's identity, as ProseMirror transactions do
      const edited = doc.copy(doc.content.replaceChild(i, edit(child)));
      expect(serializeBlocks(edited)).toEqual(serializeBlocks(edited, false));
      const removed = doc.copy(doc.content.cut(0, off).append(doc.content.cut(off + child.nodeSize)));
      expect(serializeBlocks(removed)).toEqual(serializeBlocks(removed, false));
    });
  });
});
