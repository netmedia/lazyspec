// Page actions: the clean HTML for the clipboard and the export page, markdown of selections, the export document.
import { afterEach, describe, it, expect, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { Fragment } from '@tiptap/pm/model';

const posted = vi.hoisted(() => [] as any[]);
vi.hoisted(() => { (globalThis as any).acquireVsCodeApi = () => ({ postMessage: (m: any) => posted.push(m) }); });

import { copyMarkdownText, exportBody, exportPage, fragmentMarkdown, headingSlug, pageTitle, richHtml, runPageAction, withPrintDiagrams } from '../src/webview/pageActions';
import { parse } from '../src/webview/markdown/markdown';
import { extensions } from '../src/webview/markdown/schema';

const MD = `# Plan & "scope"

Some **bold**, *italic*, \`code\` and a [link](https://example.com).

> quoted words

| A | B |
| - | - |
| 1 | 2 |

- [x] done
- [ ] open

\`\`\`js
const a = 1;
\`\`\`

> [!NOTE]
> Heads up

![logo](assets/logo.png) and ![remote](https://example.com/x.png)

## Details

text
`;

// destroy every editor: a live view's DOM-observer timer would fire after jsdom is torn down (unhandled error, exit 1)
const editors: Editor[] = [];
afterEach(() => { editors.splice(0).forEach((e) => e.destroy()); });

function editorFor(md: string) {
  const e = new Editor({ element: document.createElement('div'), extensions: extensions(), content: '' });
  editors.push(e);
  e.commands.setContent(parse(md), { emitUpdate: false });
  return e;
}

describe('rich HTML', () => {
  const e = editorFor(MD);
  const html = richHtml(e.state.doc.content, e.schema);

  it('is semantic and carries no editor internals', () => {
    expect(html).not.toMatch(/\b(class|id|contenteditable|draggable)=/);
    expect(html).not.toMatch(/data-|md-|ProseMirror|<button|<label|<input|colgroup/);
    expect(html).toContain('<h1');
    expect(html).toContain('<strong>bold</strong>');
    expect(html).toMatch(/<a [^>]*href="https:\/\/example.com"/);
  });

  it('puts light inline styles on tables, code and quotes', () => {
    const d = new DOMParser().parseFromString(html, 'text/html');
    const style = (sel: string) => d.querySelector(sel)!.getAttribute('style') ?? '';
    expect(style('table')).toContain('border-collapse:collapse');
    expect(style('td')).toMatch(/border:1px solid.*padding:6px 10px/);
    expect(style('th')).toContain('font-weight:600');
    expect(style('pre')).toMatch(/monospace/);
    expect(style('p code')).toMatch(/monospace.*background/);
    expect(style('blockquote')).toContain('border-left:4px');
  });

  it('turns task items into text boxes and alerts into a label', () => {
    expect(html).toContain('☑ done');
    expect(html).toContain('☐ open');
    expect(html).not.toContain('[!NOTE]');
    expect(html).toContain('<strong>Note</strong>');
  });

  it('keeps remote images and replaces local ones (no webview URI leaks)', () => {
    expect(html).toContain('src="https://example.com/x.png"');
    expect(html).toContain('[logo]');
    expect(html).not.toContain('assets/logo.png');
  });
});

describe('markdown of fragments', () => {
  const e = editorFor(MD);
  it('serializes a block, a slice inside a paragraph, and the page', () => {
    expect(fragmentMarkdown(Fragment.from(e.state.doc.child(0)))).toMatch(/^# Plan/);
    expect(fragmentMarkdown(Fragment.from(e.state.doc.child(1)))).toContain('**bold**');
    const start = e.state.doc.child(0).nodeSize + 1; // paragraph text "Some bold, …"
    expect(fragmentMarkdown(e.state.doc.slice(start + 5, start + 9).content)).toBe('**bold**');
    expect(fragmentMarkdown(e.state.doc.slice(start, start + 4).content)).toBe('Some');
  });

  it('copyMarkdown posts the page, or the given fragment', () => {
    posted.length = 0;
    copyMarkdownText(e);
    expect(posted[0].type).toBe('copyText');
    expect(posted[0].text).toMatch(/\| A\s+\| B\s+\|/);
    expect(posted[0].text).toContain('## Details');
    copyMarkdownText(e, Fragment.from(e.state.doc.child(1)));
    expect(posted[1].text).toMatch(/^Some \*\*bold\*\*/);
  });
});

describe('export page', () => {
  const e = editorFor(MD);
  const body = exportBody(e.state.doc.content, e.schema);
  const page = exportPage(body, pageTitle(e.state.doc), 'n0nce');

  it('is standalone, light, titled and prints on load', () => {
    expect(page.startsWith('<!doctype html>')).toBe(true);
    expect(page).toContain('<body class="vscode-light">');
    expect(page).toContain('<title>Plan &#38; &#34;scope&#34;</title>');
    expect(page).toContain('@page { margin: 18mm; }');
    expect(page).toContain(`<script nonce="n0nce">addEventListener('load',()=>setTimeout(print,300))</script>`);
    expect(page).toContain(`script-src 'nonce-n0nce'`);
    expect(page).toContain('<div id="editor"><div class="md-page"><div class="ProseMirror">');
  });

  it('keeps no widgets and defers local images to the host', () => {
    expect(body).not.toMatch(/md-copy|md-lines|<button|contenteditable/);
    expect(body).toMatch(/<img[^>]*data-md-src="assets\/logo\.png"/);
    expect(body).not.toMatch(/<img[^>]*data-md-src[^>]*\ssrc=/);
  });

  it('drops link targets that could run code', () => {
    const x = editorFor('[bad](javascript:alert(1)) [ok](https://a.b) [rel](notes/x.md)');
    const b = exportBody(x.state.doc.content, x.schema);
    expect(b).not.toContain('javascript:');
    expect(b).toContain('href="https://a.b"');
    expect(b).toContain('href="notes/x.md"');
  });

  it('draws mermaid blocks in the print palette and keeps the source when a block does not render', async () => {
    const x = editorFor('```mermaid\nflowchart LR\n  a --> b\n```\n\n```mermaid\nnot a diagram\n```\n\n```js\nlet a\n```');
    const b = exportBody(x.state.doc.content, x.schema);
    const seen: string[] = [];
    const out = await withPrintDiagrams(b, async (src) => {
      seen.push(src);
      return src.startsWith('flowchart') ? { svg: '<svg id="p1" viewBox="0 0 170 2800" width="100%"><g class="node"></g></svg>' } : { error: 'Syntax error' };
    });
    expect(seen).toEqual(['flowchart LR\n  a --> b', 'not a diagram']);
    expect(out).toMatch(/<figure class="md-print-diagram"><svg[^>]*width="170"[^>]*height="2800"/);
    expect(out).toContain('not a diagram</code></pre>');
    expect(out).toContain('language-js');
    expect(out).not.toContain('flowchart LR');
  });

  it('title falls back to Document', () => {
    expect(pageTitle(editorFor('just text').state.doc)).toBe('Document');
  });
});

describe('commands and slugs', () => {
  it('exportPdf posts html and title', () => {
    posted.length = 0;
    runPageAction(editorFor(MD), 'exportPdf');
    expect(posted[0].type).toBe('exportPdf');
    expect(posted[0].title).toBe('Plan & "scope"');
    expect(posted[0].html).toContain('<!doctype html>');
  });
  it('slug of a heading by position', () => {
    const e = editorFor('# One\n\ntext\n\n## One\n');
    let second = -1;
    e.state.doc.forEach((n, off) => { if (n.type.name === 'heading') second = off; });
    expect(headingSlug(e.state.doc, 0)).toBe('one');
    expect(headingSlug(e.state.doc, second)).toBe('one-1');
    expect(headingSlug(e.state.doc, 7)).toBeUndefined();
  });
});
