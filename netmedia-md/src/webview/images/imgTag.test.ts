// Tests for raw <img> parsing/editing (imgTag.ts) and the resize hazard against the real parser.
import { describe, it, expect } from 'vitest';
import { altFromName, buildImgHtml, parseImgHtml, resizeImgHtml, safeDim, setImgAttr } from './imgTag';

describe('raw <img> tags', () => {
  it('parses a plain tag with whitelisted attributes', () => {
    const t = parseImgHtml('<img src="a%20b.png" alt="A &amp; B" width="320" onerror="x()">')!;
    expect(t).toMatchObject({ src: 'a%20b.png', alt: 'A & B', width: '320', height: null, link: null });
  });
  it('accepts single quotes, unquoted values, self-closing and an <a href> wrapper', () => {
    expect(parseImgHtml("<img src='x.png' width=40 />")?.width).toBe('40');
    expect(parseImgHtml('<a href="https://x.dev"><img src="x.png"></a>')?.link).toBe('https://x.dev');
  });
  it('rejects anything else', () => {
    for (const s of ['<img alt="no src">', '<img src="x"> tail', '<a href="x"><img src="y">', '<b><img src="x"></b>', '<a name="n"><img src="x"></a>', '<imgx src="x">', '<img src="x"><img src="y">'])
      expect(parseImgHtml(s), s).toBeNull();
  });
  it('edits one attribute in place', () => {
    const src = '<IMG  align=center src="x.png" alt="">';
    expect(setImgAttr(src, 'alt', 'Say "hi" <3')).toBe('<IMG  align=center src="x.png" alt="Say &quot;hi&quot; &lt;3">');
    expect(setImgAttr(src, 'width', '10')).toBe('<IMG  align=center src="x.png" alt="" width="10">');
    expect(setImgAttr('<img src="x"/>', 'width', '10')).toBe('<img src="x" width="10"/>');
    expect(setImgAttr('<a href="h"><img src="x"></a>', 'src', 'y.png')).toBe('<a href="h"><img src="y.png"></a>');
  });
  it('resizes, scaling a numeric height', () => {
    expect(resizeImgHtml('<img src="x" width="200" height="100">', 100)).toBe('<img src="x" width="100" height="50">');
    expect(resizeImgHtml('<img src="x">', 64)).toBe('<img src="x" width="64">');
  });
  it('builds the GitHub form, escaped, with an optional link', () => {
    expect(buildImgHtml({ src: 'a"b.png', alt: 'x & y', width: 300 })).toBe('<img src="a&quot;b.png" alt="x &amp; y" width="300">');
    expect(buildImgHtml({ src: 'x.png', alt: 'a', width: 5, link: 'https://e.com/?a=1&b=2' })).toBe('<a href="https://e.com/?a=1&amp;b=2"><img src="x.png" alt="a" width="5"></a>');
  });
  it('helpers', () => {
    expect(safeDim('300px')).toBe('300');
    expect(safeDim('50%')).toBe('50%');
    expect(safeDim('expression(1)')).toBeNull();
    expect(altFromName('my_logo--v2.final.png')).toBe('my logo v2.final');
  });
});

import { htmlBlockHazard, normRel, renameSrc, sameFile } from './imgTag';
import { parse, serialize } from '../markdown/markdown';

describe('same file / rename', () => {
  it('normalizes every spelling of one path', () => {
    for (const s of ['./assets/a b.png', 'assets/a%20b.png', '<assets/a b.png>', 'x/../assets/A B.png?v=1#h']) expect(normRel(s), s).toBe('assets/a b.png');
    expect(sameFile('https://e.com/a.png', 'a.png')).toBe(false);
  });
  it('keeps prefix, query and encoding style', () => {
    expect(renameSrc('./assets/a%20b.png?v=2', 'new name.png')).toBe('./assets/new%20name.png?v=2');
    expect(renameSrc('assets/a b.png', 'new name.png')).toBe('assets/new name.png');
    expect(renameSrc('pic.png', 'č.png')).toBe('%C4%8D.png');
  });
});

describe('resize → <img>: surrounding text still parses as text', () => {
  const kidsOf = (p: any) => (p.content ?? []).map((k: any) => ({ type: k.type, text: k.text }));
  /** Replace the first image in the doc JSON with the raw <img> a resize writes; returns [hazard, reparsed doc]. */
  function resize(md: string) {
    const doc: any = parse(md);
    let hazard = false;
    const walk = (node: any, parentType: string, siblings: any[]) => {
      (node.content ?? []).forEach((k: any, i: number) => {
        if (k.type === 'image') {
          // a lone image may come back as a doc-level node (the editor wraps it in a paragraph): alone = no hazard
          hazard = node.type !== 'doc' && htmlBlockHazard(kidsOf(node), i, parentType !== 'doc', siblings.indexOf(node) < siblings.length - 1);
          node.content[i] = { type: 'rawInline', attrs: { html: buildImgHtml({ src: k.attrs.src, alt: k.attrs.alt, width: 100 }) } };
        } else walk(k, node.type, node.content);
      });
    };
    walk(doc, 'root', [doc]);
    return { hazard, out: serialize(doc), again: parse(serialize(doc)) as any };
  }
  const texts = (n: any): string[] => (n.type === 'text' ? [n.text] : n.type === 'rawBlock' ? [] : (n.content ?? []).flatMap(texts));
  it('inline image with text on both sides', () => {
    const r = resize('Before ![a](x.png) after.\nnext line\n');
    expect(r.hazard).toBe(false);
    expect(r.out).toContain('<img src="x.png" alt="a" width="100">');
    expect(texts(r.again).join('')).toMatch(/Before .*after\.[\s\S]*next line/);
  });
  it('image alone in its paragraph → an HTML block of just the tag (rendered as an image)', () => {
    const r = resize('Intro.\n\n![a](x.png)\n\nOutro.\n');
    expect(r.hazard).toBe(false);
    expect(r.again.content.map((b: any) => b.type)).toEqual(['paragraph', 'rawBlock', 'paragraph']);
    expect(texts(r.again)).toEqual(['Intro.', 'Outro.']);
  });
  it('image opening a line with more lines after it is refused (they would turn into raw HTML)', () => {
    const r = resize('![a](x.png)\nmore text\n');
    expect(r.hazard).toBe(true);
    expect(texts(r.again).join('')).not.toContain('more text'); // proves the hazard is real
  });
  it('image alone in a list item that has nested content is refused', () => {
    expect(resize('- ![a](x.png)\n  - child\n').hazard).toBe(true);
    expect(resize('- ![a](x.png)\n- next\n').hazard).toBe(false);
  });
});
