// ":" emoji picker: ":smi" at a word start opens a list; picking inserts the Unicode character (not the :shortcode:).
// Data: gemoji (emojiData.ts), indexed on first use. Guards live in inlineSuggest.ts (not mid-word, not in code/links).
import { EMOJI_DATA } from './emojiData';
import { inlineSuggestion } from './inlineSuggest';

export interface Emoji { char: string; code: string; aliases: string[]; tags: string }

let index: Emoji[] | undefined;
const all = (): Emoji[] => (index ??= EMOJI_DATA.trim().split('\n').map((l) => {
  const [char, codes, tags] = l.split('|');
  const [code, ...aliases] = codes.split(',');
  return { char, code, aliases, tags: tags ?? '' };
}));

/** Emoji for the text typed after ":" - best match first (pure; ≥2 chars, first not a digit, so "10:30"-like input stays quiet). */
export function findEmoji(query: string, limit = 8): Emoji[] {
  const q = query.toLowerCase();
  if (q.length < 2 || !/^[a-z+-][a-z0-9_+-]*$/.test(q)) return [];
  const hits: { e: Emoji; s: number }[] = [];
  for (const e of all()) {
    const s = e.code.startsWith(q) ? 0 : e.aliases.some((a) => a.startsWith(q)) ? 1 : e.code.includes(q) ? 2 : e.tags.split(' ').some((t) => t.startsWith(q)) ? 3 : -1;
    if (s >= 0) hits.push({ e, s });
  }
  return hits.sort((a, b) => a.s - b.s || a.e.code.length - b.e.code.length).slice(0, limit).map((h) => h.e);
}

export const emojiExtension = () => inlineSuggestion<Emoji>({
  name: 'emojiPicker',
  char: ':',
  label: 'Emoji',
  items: (q) => findEmoji(q),
  row: (e) => ({ title: e.code, icon: e.char }),
  apply: (editor, at, e) => { editor.chain().focus().insertContentAt(at, e.char).run(); },
});
