// Markdown list tokenizers: split changed ordered delimiters and bound the cost of task-list probes.
import { OrderedList, TaskList } from '@tiptap/extension-list';

/** CommonMark: changing the delimiter (`1.` → `1)`) starts a new list. Tiptap's tokenizer ignores that, so cut there. */
const baseOrderedTokenizer = OrderedList.config.markdownTokenizer!;
function cutAtDelimiterChange(src: string): string {
  const first = /^( *)\d{1,9}([.)])[ \t]/.exec(src);
  if (!first) return src;
  let at = 0;
  for (const line of src.split('\n')) {
    const m = /^( *)\d{1,9}([.)])[ \t]/.exec(line);
    if (at > 0 && m && m[1].length === first[1].length && m[2] !== first[2]) return src.slice(0, at);
    at += line.length + 1;
  }
  return src;
}
export const OrderedListSplit = OrderedList.extend({
  markdownTokenizer: { ...baseOrderedTokenizer, tokenize: (src, t, lx) => baseOrderedTokenizer.tokenize(cutAtDelimiterChange(src), t, lx) },
});

// The upstream tokenizer splits the entire remaining document into lines on every probe.
// Only a task item (possibly following blank lines) can start a task list.
const taskTokenizer = TaskList.config.markdownTokenizer!;
export const MarkdownTaskList = TaskList.extend({
  markdownTokenizer: {
    ...taskTokenizer,
    tokenize(src, tokens, lexer) {
      if (/^\s*[-+*]\s+\[[ xX]\]\s+/.test(src)) return taskTokenizer.tokenize(src, tokens, lexer);
    },
  },
});
