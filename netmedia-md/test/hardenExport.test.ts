// The exported page keeps only the host's CSP and print script, whatever HTML the webview sent.
import { describe, expect, it } from 'vitest';
import { hardenExport } from '../src/shared/hardenExport';

const page = (body: string, head = '') => `<!doctype html><html><head><meta charset="utf-8">${head}<title>x</title></head><body>${body}</body></html>`;

describe('hardenExport', () => {
  it('replaces the webview CSP and script with the host ones, CSP first in <head>', () => {
    const out = hardenExport(page('<p>Hi</p><script nonce="a">alert(1)</script>', `<meta http-equiv="Content-Security-Policy" content="script-src 'unsafe-inline'">`));
    expect(out).not.toContain('alert(1)');
    expect(out).not.toContain("'unsafe-inline'\">");
    expect(out.match(/Content-Security-Policy/g)).toHaveLength(1);
    expect(out).toMatch(/<head><meta http-equiv="Content-Security-Policy" content="default-src 'none';[^"]*script-src 'nonce-[\w-]+'">/);
    expect(out.match(/<script\b/g)).toHaveLength(1);
    expect(out).toMatch(/<script nonce="[\w-]+">addEventListener\('load',\(\)=>setTimeout\(print,300\)\)<\/script><\/body>/);
  });
  it('strips frames, embeds, base, links, forms and refresh metas', () => {
    const out = hardenExport(page(`<img src="x"><a href="#">a</a><iframe src="https://evil"></iframe><object data="x"></object><embed src="x"><base href="https://evil/"><link rel="stylesheet" href="https://evil/x.css"><form action="https://evil"><input></form>`, '<meta http-equiv="refresh" content="0;url=https://evil">'));
    for (const bad of ['<iframe', '<object', '<embed', '<base', '<link', '<form', 'refresh']) expect(out).not.toContain(bad);
    expect(out).toContain('<img src="x">');
    expect(out).toContain('<a href="#">a</a>');
  });
  it('leaves quoted attribute text containing on...= intact and still injects the CSP', () => {
    const out = hardenExport(page('<img src="x" alt="a onx=b" title=" onerror=alert(1) ">'));
    expect(out).toContain('<img src="x" alt="a onx=b" title=" onerror=alert(1) ">');
    expect(out).toContain('Content-Security-Policy');
    expect(out).toMatch(/script-src 'nonce-[\w-]+'/);
  });
  it('removes a refresh meta in any attribute order, quoting or case', () => {
    const out = hardenExport(page('<p>x</p>', "<META CONTENT='0;url=https://evil' HTTP-EQUIV=refresh>"));
    expect(out).not.toMatch(/refresh/i);
    expect(out.match(/<meta\b/gi)?.length).toBe(2); // charset + host CSP
  });
  it('drops a refresh meta that hides > inside a quoted attribute', () => {
    const out = hardenExport(page('<meta data-x=">" http-equiv="refresh" content="0;url=https://evil.example">'));
    expect(out).not.toMatch(/refresh|evil\.example/i);
  });
  it('keeps document text that merely looks like markup (already escaped by the serializer)', () => {
    const out = hardenExport(page('<pre><code>&lt;script&gt;alert(1)&lt;/script&gt; onclick=</code></pre>'));
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt; onclick=');
  });
  it('uses a fresh nonce every time', () => {
    const n = (s: string) => /nonce-([\w-]+)/.exec(s)![1];
    expect(n(hardenExport(page('')))).not.toBe(n(hardenExport(page(''))));
  });
  it('puts the host policy before document input and requires opt-in for remote images', () => {
    const html = '<!-- <head> --><img src="https://example.com/photo.png">';
    const out = hardenExport(html);
    expect(out).toMatch(/^<!doctype html><html><head><meta http-equiv="Content-Security-Policy"/);
    expect(out).toContain("img-src data:; style-src");
    expect(out).toContain("base-uri 'none'; form-action 'none'");
    expect(hardenExport(html, true)).toContain("img-src data: https:; style-src");
  });
});
