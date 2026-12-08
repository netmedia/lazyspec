// @vitest-environment node
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { WordNode } from '../shared/wordExport';
import { makeWord } from './wordExport';

const t = (text: string): WordNode => ({ tag: '#text', text });
const part = (tag: string, ...children: WordNode[]): WordNode => ({ tag, children });

describe('Word export', () => {
  it('writes editable structure, numbering, safe hyperlinks, and embedded images', async () => {
    const png = await readFile(new URL('../../icon.png', import.meta.url));
    const calls: string[] = [];
    const bytes = await makeWord([
      part('h1', t('Release & Review')),
      part('p', part('strong', t('Bold')), { ...part('a', t('Reference')), href: 'https://example.com/?a=1&b=2' },
        { ...part('a', t('Unsafe URL')), href: 'javascript:alert(1)' }),
      { ...part('ol', part('li', part('p', t('First step')), part('ul', part('li', part('p', t('Nested')))))), start: 4 },
      part('table', part('tbody', part('tr', part('th', part('p', t('Status')))), part('tr', part('td', part('p', t('Ready')))))),
      part('pre', part('code', t('first\nsecond'))),
      { tag: 'img', alt: 'Mermaid diagram', png: png.toString('base64') },
      { tag: 'img', alt: 'Second Mermaid diagram', png: png.toString('base64') },
      part('p', { tag: 'img', alt: 'Local image', src: 'assets/image.png' },
        { tag: 'img', alt: 'Unsupported image', src: 'missing.svg' }),
    ], 'Release & Review', async (src) => { calls.push(src); return src.endsWith('.png') ? png : undefined; });
    const zip = await JSZip.loadAsync(bytes);
    const doc = await zip.file('word/document.xml')!.async('text');
    const relationships = await zip.file('word/_rels/document.xml.rels')!.async('text');
    const numbering = await zip.file('word/numbering.xml')!.async('text');
    expect(doc).toContain('Release &amp; Review');
    expect(doc).toContain('w:val="Heading1"');
    expect(doc).toContain('<w:tbl>');
    expect(doc).toContain('<w:br/>');
    expect(doc).toContain('Mermaid diagram');
    expect(doc.match(/<w:keepLines(?:\s[^>]*)?\/>/g)).toHaveLength(4);
    expect(doc.split('</w:p>').filter(p => p.includes('Mermaid diagram'))).toHaveLength(2);
    expect(doc).toContain('[Unsupported image]');
    expect(numbering).toContain('w:start w:val="4"');
    expect(relationships).toContain('https://example.com/?a=1&amp;b=2');
    expect(relationships).not.toContain('javascript:');
    expect(Object.keys(zip.files).some(name => name.startsWith('word/media/') && name.endsWith('.png'))).toBe(true);
    expect(calls).toEqual(['assets/image.png', 'missing.svg']);
  });

  it('rejects unexpected tags and excessive nesting before loading any assets', async () => {
    const readImage = async () => { throw new Error('unexpected asset lookup'); };
    await expect(makeWord([part('script', t('…'))], '', readImage)).rejects.toThrow(/invalid/);
    let deep = t('deep');
    for (let i = 0; i < 52; i++) deep = part('div', deep);
    await expect(makeWord([deep], '', readImage)).rejects.toThrow(/nested/);
  });
});
