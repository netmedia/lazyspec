// Tests for the pure image reference extraction (shared/imageRefs.ts).
import { describe, it, expect } from 'vitest';
import { imageRefs, pathKey, resolveRefs } from './imageRefs';

const targets = (t: string) => imageRefs(t).map((r) => `${r.kind}:${r.target}`);

describe('imageRefs', () => {
  it('every form, with its kind', () => {
    expect(targets('![a](x.png "t") [l](<y z.png>) [![b](badge.svg)](https://ci)\n[d]: ./r.png\n<img alt="" src=\'h.png\'> <IMG SRC=u.png>\n<source srcset="s1.png 1x, s2.png 2x">')).toEqual([
      'image:x.png', 'link:y z.png', 'image:badge.svg', 'link:https://ci', 'def:./r.png', 'html:h.png', 'html:u.png', 'html:s1.png', 'html:s2.png',
    ]);
  });
  it('unescapes markdown escapes and decodes entities in src', () => {
    expect(targets('![a](a\\(1\\).png) ![b](my\\_img.png) <img src="R&amp;D.png">')).toEqual(['image:a(1).png', 'image:my_img.png', 'html:R&D.png']);
  });
  it('Obsidian embeds and links', () => {
    expect(targets('![[x.png]] ![[sub/y.png|200]] [[z.png#h]] [[note]]')).toEqual(['embed:x.png', 'embed:sub/y.png', 'wiki:z.png', 'wiki:note']);
  });
});

describe('resolveRefs', () => {
  const roots = ['/ws'];
  it('relative refs resolve from the file folder; schemes never match', () => {
    const r = resolveRefs('![a](../assets/a%20b.png) ![w](https://x/ws/docs/w.png)', '/ws/docs/notes', roots);
    expect(r.refers('/ws/docs/assets/a b.png')).toBe(true);
    expect(r.refers('/ws/docs/w.png')).toBe(false);
  });
  it('a leading / is tried from the filesystem root and from each workspace root', () => {
    const r = resolveRefs('![](/assets/x.png)', '/ws/docs', ['/ws', '/other']);
    for (const f of ['/assets/x.png', '/ws/assets/x.png', '/other/assets/x.png']) expect(r.refers(f), f).toBe(true);
    expect(r.refers('/ws/docs/assets/x.png')).toBe(false);
  });
  it('Obsidian targets match by basename or vault-relative path anywhere', () => {
    const r = resolveRefs('![[x.png|300]] and ![[img/y.png]]', '/ws/a', roots);
    expect(r.refers('/ws/deep/attachments/x.png')).toBe(true);
    expect(r.refers('/ws/b/img/y.png')).toBe(true);
    expect(r.refers('/ws/b/y.png')).toBe(false);
    expect(r.refers('/ws/xx.png')).toBe(false);
  });
  it('escapes, entities, NFC and case all match the file on disk', () => {
    const nfd = 'c\u030c.png'; // č stored decomposed (NFD) on disk
    const r = resolveRefs('![](a\\(1\\).png) <img src="R&amp;D.png"> ![](\u010d.png) ![](UP.PNG)', '/ws', roots);
    for (const f of ['/ws/a(1).png', '/ws/R&D.png', `/ws/${nfd}`, '/ws/up.png']) expect(r.refers(f), f).toBe(true);
    expect(pathKey(nfd)).toBe(pathKey('\u010d.png'));
  });
  it('separates references the webview cannot remove (links, definitions, Obsidian)', () => {
    expect(resolveRefs('![a](x.png) <img src="x.png">', '/ws', roots).refersNonImage('/ws/x.png')).toBe(false);
    for (const t of ['[see](x.png)', '[r]: x.png', '![[x.png]]']) expect(resolveRefs(`![a](x.png)\n${t}`, '/ws', roots).refersNonImage('/ws/x.png'), t).toBe(true);
  });
});
