// A source line from a chat link lands on its own visual block, without editing the document.
import { afterEach, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { extensions } from './markdown/schema';
import { composeBody, parse, sourceMap, splitFrontmatter } from './markdown/markdown';
import { revealExactLine } from './revealLine';

const editors: Editor[] = [];
afterEach(() => { for (const editor of editors.splice(0)) editor.destroy(); vi.restoreAllMocks(); });

const MD = `---
title: Offer
---

# Title

Intro.

- one
- two
  - nested
- three

1. first
2. second

Tasks:

- [ ] open
- [x] done

| A | B |
| - | - |
| r1 | x |
| r2 | y |

\`\`\`ts
const a = 1;
const b = 2;
\`\`\`

> quoted

<del>old </del><ins>new</ins> end.
`;

function reveal(md: string, line: number) {
  const editor = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: extensions(), content: parse(splitFrontmatter(md).body) });
  editors.push(editor);
  vi.spyOn(editor.view, 'coordsAtPos').mockReturnValue({ top: 0, bottom: 10, left: 0, right: 0 });
  window.scrollBy = vi.fn();
  const doc = editor.state.doc;
  const { frontmatter, body } = splitFrontmatter(md);
  const { text, starts } = composeBody(doc, sourceMap(body, doc));
  const found = revealExactLine(editor, md, { source: frontmatter + text, body: text, starts }, line - 1);
  expect(editor.state.doc.eq(doc)).toBe(true);
  const { $head } = editor.state.selection;
  const rest = $head.parent.textContent.slice($head.parentOffset).split('\n')[0];
  return found ? rest : undefined;
}

const at = (text: string) => MD.split('\n').indexOf(text) + 1;
it.each([
  ['# Title', 'Title'], ['Intro.', 'Intro.'], ['- two', 'two'], ['  - nested', 'nested'], ['- three', 'three'], ['2. second', 'second'],
  ['- [x] done', 'done'], ['| r2 | y |', 'r2'], ['const b = 2;', 'const b = 2;'], ['> quoted', 'quoted'],
  ['<del>old </del><ins>new</ins> end.', 'old new end.'],
])('goes to %j', (source, text) => { expect(reveal(MD, at(source))).toBe(text); });

it('uses the block before a blank line, and the last one past the end', () => {
  expect(reveal(MD, at('# Title') + 1)).toBe('Title');
  expect(reveal(MD, 999)).toBe('old new end.');
});

it('leaves frontmatter lines to the ordinary scroll', () => { expect(reveal(MD, 2)).toBeUndefined(); });
