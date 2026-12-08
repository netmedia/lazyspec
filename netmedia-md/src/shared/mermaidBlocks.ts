// Finds the ```mermaid fences in markdown text with exact offsets, so a diagram tab (host/diagramTab.ts) can show one block
// and write its edits back into that block's body only. Counts only real mermaid fences: one inside another code fence
// (```markdown … ```mermaid … ```) is text, as the editor sees it. Handles block quotes and list items: the body's line
// prefix (`> `, indentation) is stripped for the tab and put back on write. Pure, no vscode import.

export interface MermaidBlock {
  /** 0-based position among the document's mermaid blocks, in source order (the webview counts the same way). */
  index: number;
  /** Prefix every body line carries (`> `, list indentation), '' at top level. */
  prefix: string;
  /** Offsets of the body in the original text: first body character … end of the last body line (before its newline). */
  bodyStart: number;
  bodyEnd: number;
  /** The body without prefixes, lines joined with \n. */
  body: string;
}

interface Line { start: number; end: number; text: string }

function lines(text: string): Line[] {
  const out: Line[] = [];
  let start = 0;
  while (start <= text.length) {
    const nl = text.indexOf('\n', start);
    const stop = nl === -1 ? text.length : nl;
    const end = stop > start && text[stop - 1] === '\r' ? stop - 1 : stop;
    out.push({ start, end, text: text.slice(start, end) });
    if (nl === -1) break;
    start = nl + 1;
  }
  return out;
}

const OPEN = /^((?:[ \t]*>)*[ \t]*(?:(?:[-*+]|\d{1,9}[.)])[ \t]+)?)(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const lead = (s: string) => /^[ \t>]*/.exec(s)![0];

/** Every mermaid block in `text`, in order. */
export function mermaidBlocks(text: string): MermaidBlock[] {
  const ls = lines(text);
  const out: MermaidBlock[] = [];
  for (let i = 0; i < ls.length; i++) {
    const m = OPEN.exec(ls[i].text);
    if (!m) continue;
    const fence = m[2];
    const isMermaid = m[3].toLowerCase() === 'mermaid';
    // body prefix: the opening prefix with a list marker turned into spaces (`> ` stays)
    const prefix = m[1].replace(/(?:[-*+]|\d{1,9}[.)])([ \t]+)$/, (all) => ' '.repeat(all.length));
    let j = i + 1;
    const close = new RegExp(`^${fence[0] === '`' ? '`' : '~'}{${fence.length},}[ \\t]*$`);
    while (j < ls.length && !close.test(ls[j].text.slice(lead(ls[j].text).length))) j++;
    if (isMermaid) {
      const body = ls.slice(i + 1, j);
      const strip = (s: string) => (s.startsWith(prefix) ? s.slice(prefix.length) : s.slice(Math.min(lead(s).length, prefix.length)));
      const bodyStart = body.length ? body[0].start : (j < ls.length ? ls[j].start : text.length);
      const bodyEnd = body.length ? body[body.length - 1].end : bodyStart;
      out.push({ index: out.length, prefix, bodyStart, bodyEnd, body: body.map((l) => strip(l.text)).join('\n') });
    }
    i = j; // skip the fence's content (a nested ```mermaid inside it is text)
  }
  return out;
}

/** The replacement for a block's body range: `body` with the block's prefix on every line and the document's line ending. */
export function bodyEdit(block: MermaidBlock, body: string, eol: '\n' | '\r\n'): { start: number; end: number; text: string } {
  const prefixed = body.replace(/\r\n/g, '\n').split('\n')
    .map((l) => (l === '' ? block.prefix.trimEnd() : block.prefix + l)).join(eol);
  const empty = block.bodyStart === block.bodyEnd && block.body === '';
  return { start: block.bodyStart, end: block.bodyEnd, text: empty && body !== '' ? prefixed + eol : prefixed };
}

/** The block a tab shows, found again after the document changed: same index with the same body, else the only block
 *  with that body, else the same index when the number of blocks did not change (it was edited elsewhere). Undefined when
 *  the block is gone, never a different diagram. `count`: how many blocks there were (unknown: trust the index). */
export function relocate(blocks: readonly MermaidBlock[], index: number, body: string, count?: number): MermaidBlock | undefined {
  if (blocks[index]?.body === body) return blocks[index];
  const same = blocks.filter((b) => b.body === body);
  if (same.length === 1) return same[0];
  return count === undefined || blocks.length === count ? blocks[index] : undefined;
}

/** The one-block document a diagram tab edits. */
export const tabMarkdown = (body: string) => '```mermaid\n' + body + (body.endsWith('\n') || body === '' ? '' : '\n') + '```\n';
