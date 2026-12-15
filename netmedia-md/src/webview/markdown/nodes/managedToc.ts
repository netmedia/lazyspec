// Markdown storage for an explicitly managed table of contents.
import { measureBuild } from '../../buildTiming';
import { Node } from '@tiptap/core';

const OPEN = '<!-- netmedia.md:toc -->';
const CLOSE = '<!-- /netmedia.md:toc -->';
const START = /(?:^|\n)<!-- netmedia\.md:toc -->[ \t]*\n/;
const END = /^<!-- \/netmedia\.md:toc -->[ \t]*(?:\n|$)/m;

export const ManagedToc = Node.create({
  name: 'managedToc',
  group: 'block',
  content: 'bulletList?',
  defining: true,
  isolating: true,
  parseHTML: () => [{ tag: 'nav[data-managed-toc]' }],
  renderHTML: () => ['nav', { 'data-managed-toc': '', 'aria-label': 'Table of contents' }, 0],
  markdownTokenizer: {
    name: 'managedToc',
    level: 'block',
    start: () => -1, // marked already interrupts a paragraph at an HTML comment
    tokenize(src, _tokens, lexer) {
      if (!src.startsWith(OPEN)) return;
      const start = START.exec(src);
      if (start?.index !== 0) return;
      const rest = src.slice(start[0].length);
      const end = END.exec(rest);
      if (!end) return;
      const body = rest.slice(0, end.index);
      // A damaged region must fall back to ordinary Markdown, preserving its contents.
      if (START.test(body)) return;
      const children = measureBuild('toc', () => lexer.blockTokens(body).filter(({ type }) => type !== 'space'));
      if (children.length && (children.length !== 1 || children[0].type !== 'list' || children[0].ordered)) return;
      return { type: 'managedToc', raw: src.slice(0, start[0].length + end.index + end[0].length), tokens: children };
    },
  },
  parseMarkdown: (token, helpers) => ({ type: 'managedToc', content: measureBuild('toc', () => helpers.parseChildren(token.tokens ?? [])) }),
  renderMarkdown: (node, helpers) => {
    const list = helpers.renderChildren(node.content ?? []).trimEnd();
    return `${OPEN}\n\n${list ? `${list}\n\n` : ''}${CLOSE}`;
  },
});
