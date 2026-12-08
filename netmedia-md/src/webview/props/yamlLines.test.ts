// yamlLines: the byte-exact invariant (an edit changes only the touched key's lines) over the frontmatter fixtures.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { splitFrontmatter } from '../markdown/markdown';
import { addProp, deleteProp, emptyFrontmatter, parseProps, renameKey, setValue } from './yamlLines';

const fm = (n: string) => splitFrontmatter(readFileSync(join(__dirname, '../../../test/fixtures', n), 'utf8')).frontmatter;
/** Lines (with terminators) that differ between two texts; asserts the rest is identical by prefix/suffix. */
const changed = (a: string, b: string) => {
  const A = a.match(/[^\n]*\n|[^\n]+$/g)!, B = b.match(/[^\n]*\n|[^\n]+$/g)!;
  let s = 0;
  while (s < A.length && s < B.length && A[s] === B[s]) s++;
  let e = 0;
  while (e < A.length - s && e < B.length - s && A[A.length - 1 - e] === B[B.length - 1 - e]) e++;
  return { from: A.slice(s, A.length - e), to: B.slice(s, B.length - e) };
};

describe('18-frontmatter', () => {
  const t = fm('18-frontmatter.md');
  const props = parseProps(t);
  it('infers kinds', () => {
    expect(props.map((p) => [p.key, p.kind])).toEqual([
      ['title', 'text'], ['tags', 'tags'], ['date', 'date'], ['draft', 'checkbox'], ['author', 'text'], ['description', 'text'],
    ]);
    expect(props[0].value).toBe('Quoted: Title with colon');
    expect(props[1].items).toEqual(['one', 'two words', 'three: colon']);
    expect(props[5].value).toBe('single quoted: value # not comment');
  });
  it('edit text keeps quote style, changes one line', () => {
    expect(changed(t, setValue(t, 0, 'New: title'))).toEqual({ from: ['title: "Quoted: Title with colon"\n'], to: ['title: "New: title"\n'] });
    expect(changed(t, setValue(t, 5, "it's fine"))).toEqual({ from: ["description: 'single quoted: value # not comment'\n"], to: ["description: 'it''s fine'\n"] });
    expect(changed(t, setValue(t, 4, 'Ana'))).toEqual({ from: ['author: Ivan Strigo\n'], to: ['author: Ana\n'] });
    expect(changed(t, setValue(t, 4, 'a: b')).to).toEqual(['author: "a: b"\n']);
    expect(changed(t, setValue(t, 4, '123')).to).toEqual(['author: "123"\n']);
  });
  it('edit checkbox, date', () => {
    expect(changed(t, setValue(t, 3, 'true')).to).toEqual(['draft: true\n']);
    expect(changed(t, setValue(t, 2, '2027-01-02')).to).toEqual(['date: 2027-01-02\n']);
  });
  it('block tags: unchanged items keep their raw line', () => {
    const r = changed(t, setValue(t, 1, ['one', 'two words', 'three: colon', 'new']));
    expect(r.from).toEqual([]);
    expect(r.to).toEqual(['  - new\n']);
    const r2 = changed(t, setValue(t, 1, ['one', 'three: colon']));
    expect(r2).toEqual({ from: ['  - two words\n'], to: [] });
  });
  it('rename, delete, add', () => {
    expect(changed(t, renameKey(t, 4, 'writer')!)).toEqual({ from: ['author: Ivan Strigo\n'], to: ['writer: Ivan Strigo\n'] });
    expect(renameKey(t, 4, 'title')).toBeNull();
    expect(changed(t, deleteProp(t, 1)).from).toEqual(['tags:\n', '  - one\n', '  - two words\n', '  - "three: colon"\n']);
    expect(changed(t, deleteProp(t, 1)).to).toEqual([]);
    expect(changed(t, addProp(t, 'status', 'text')!)).toEqual({ from: [], to: ['status:\n'] });
  });
});

describe('19-frontmatter-only', () => {
  const t = fm('19-frontmatter-only.md');
  it('edits keep the fences ', () => {
    expect(changed(t, setValue(t, 1, 'page'))).toEqual({ from: ['layout: post\n'], to: ['layout: page\n'] });
    expect(setValue(t, 0, 'X').endsWith('\n---\n')).toBe(true);
    const bare = '---\na: 1\n---'; // closing fence at EOF without newline
    expect(setValue(bare, 0, '2')).toBe('---\na: 2\n---');
    expect(addProp(bare, 'b', 'text')).toBe('---\na: 1\nb:\n---');
  });
  it('deleting every property keeps a parseable frontmatter', () => {
    const empty = deleteProp(deleteProp(t, 0), 0);
    expect(empty).toBe('---\n\n---\n');
    expect(splitFrontmatter(empty).frontmatter).toBe(empty);
    expect(addProp(emptyFrontmatter(), 'title', 'text')).toBe('---\ntitle:\n---\n');
  });
});

describe('25-crlf-frontmatter', () => {
  const t = fm('25-crlf-frontmatter.md');
  it('keeps CRLF on every line', () => {
    expect(changed(t, setValue(t, 0, 'Edited'))).toEqual({ from: ['title: CRLF front\r\n'], to: ['title: Edited\r\n'] });
    expect(changed(t, setValue(t, 1, ['a', 'b', 'c: d']))).toEqual({ from: ['tags: [a, b]\r\n'], to: ['tags: [a, b, "c: d"]\r\n'] });
    expect(changed(t, addProp(t, 'n', 'number')!)).toEqual({ from: [], to: ['n: 0\r\n'] });
    expect(renameKey(t, 0, 'name')!.startsWith('---\r\nname: CRLF front\r\n')).toBe(true);
    expect(deleteProp(t, 0)).toBe('---\r\ntags: [a, b]\r\n---\r\n\r\n'.slice(0, -2));
  });
});

describe('complex and odd YAML is never rewritten', () => {
  const t = '---\n# top comment\nobj:\n  a: 1\n  b: 2\n\nnote: |\n  multi\n  line\nanch: &x foo\nlist: [a, [b]]\nn: 5 # trailing\nflag: yes\n---\n';
  it('classifies', () => {
    expect(parseProps(t).map((p) => [p.key, p.kind])).toEqual([['obj', 'complex'], ['note', 'complex'], ['anch', 'complex'], ['list', 'complex'], ['n', 'number'], ['flag', 'text']]);
  });
  it('ops on complex entries are no-ops; others keep comments and blank lines', () => {
    expect(setValue(t, 0, 'x')).toBe(t);
    expect(setValue(t, 3, ['x'])).toBe(t);
    expect(changed(t, setValue(t, 4, '6'))).toEqual({ from: ['n: 5 # trailing\n'], to: ['n: 6 # trailing\n'] });
    expect(changed(t, deleteProp(t, 4)).to).toEqual([]);
  });
});
