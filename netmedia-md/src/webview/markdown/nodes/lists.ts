// Ordered list that starts a new list where the delimiter changes (`1.` → `1)`), as CommonMark requires.
import { OrderedList } from '@tiptap/extension-list';

/** CommonMark: changing the delimiter (`1.` → `1)`) starts a new list. Tiptap's tokenizer ignores that, so cut there. */
const baseOrderedTokenizer = (OrderedList as any).config.markdownTokenizer;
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
  markdownTokenizer: { ...baseOrderedTokenizer, tokenize: (src: string, t: any, lx: any) => baseOrderedTokenizer.tokenize(cutAtDelimiterChange(src), t, lx) },
});
