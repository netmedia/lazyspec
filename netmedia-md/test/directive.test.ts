// Comment directives: recognised ones become atoms and save unchanged; other comments stay raw.
import { describe, it, expect } from 'vitest';
import { parse, toMarkdown } from '../src/webview/markdown/markdown';
import { directiveInfo, sanitizePreviewHtml, titleForSlug } from '../src/webview/markdown/nodes/directive';

const names = (md: string) => JSON.stringify(parse(md));
describe('child preview sanitizer', () => {
  const clean = (html: string) => { const d = document.createElement('div'); d.append(sanitizePreviewHtml(html)); return d.innerHTML; };
  it('drops dangerous elements, handlers, styles, ids and names', () => {
    const out = clean('<h2 id="x" onclick="a()" style="x:y">T</h2><script>alert(1)</script><form><input name="n"></form><iframe src="/x"></iframe><object></object><embed><style>p{}</style><p class="c" name="n" onmouseover="a()">Hi <strong>b</strong></p>');
    expect(out).toBe('<h2>T</h2><p class="c">Hi <strong>b</strong></p>');
  });
  it('allows only safe link and image URLs', () => {
    expect(clean('<a href="javascript:alert(1)">a</a>')).toBe('<a>a</a>');
    expect(clean('<a href="data:text/html,x">a</a>')).toBe('<a>a</a>');
    expect(clean('<a href="https://x.test/p" target="_blank">a</a><a href="/p">b</a><a href="#s">c</a>')).toBe('<a href="https://x.test/p">a</a><a href="/p">b</a><a href="#s">c</a>');
    expect(clean('<img src="https://evil.test/x.png" alt="a" onerror="a()">')).toBe('<img alt="a">');
    expect(clean('<img src="/img/a.png" alt="a">')).toBe('<img src="/img/a.png" alt="a">');
  });
  it('unwraps unknown elements and keeps their text', () => {
    expect(clean('<section><p>x</p></section><b>y</b>')).toBe('<p>x</p>y');
  });
});
describe('comment directives', () => {
  it('round-trips unchanged', () => {
    const md = '# T\n\n<!-- child: pricing-basics -->\n\n<!-- children -->\n\n<!-- more -->\n\nText\n';
    expect(toMarkdown(md)).toBe(md);
    expect(names(md)).toContain('commentDirective');
  });
  it('keeps other comments as raw blocks', () => {
    const md = '<!-- note to self -->\n\nText\n';
    expect(names(md)).not.toContain('commentDirective');
    expect(toMarkdown(md)).toBe(md);
  });
  it('resolves titles by file name', () => {
    const list = [{ title: 'Basics', detail: 'guide/pages/pricing/basics.md', href: 'x' }, { title: 'Folder', detail: 'guide/pages/projects/index.md', href: 'y' }];
    expect(titleForSlug(list, 'basics')).toBe('Basics');
    expect(titleForSlug(list, 'projects')).toBe('Folder');
    expect(titleForSlug(list, 'none')).toBeUndefined();
    expect(directiveInfo('<!-- child: a-b -->')).toEqual({ kind: 'child', slug: 'a-b' });
  });
});
