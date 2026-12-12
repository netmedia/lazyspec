// "@" date picker: Today / Tomorrow / Yesterday / Pick date… - inserts plain ISO text `YYYY-MM-DD` (local date).
import type { Editor } from '@tiptap/core';
import { inlineSuggestion } from './inlineSuggest';
import { Popup, el, filterItems } from './popup';

/** Local-date ISO string for today + `days` (not UTC, so late evening stays today). */
export function isoDate(days = 0, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

interface DateChoice { title: string; keys: string; days?: number }
const CHOICES: DateChoice[] = [
  { title: 'Today', keys: 'now', days: 0 },
  { title: 'Tomorrow', keys: 'next', days: 1 },
  { title: 'Yesterday', keys: 'previous', days: -1 },
  { title: 'Pick date…', keys: 'calendar choose date' },
];

/** Small popup holding a native date input; Enter or a chosen date inserts it, Esc/blur cancels. */
function pickDate(editor: Editor, at: number) {
  const p = new Popup('md-slash md-datepick', 'listbox', 'Pick date');
  const input = el('input', 'md-input md-date-input');
  input.type = 'date';
  input.value = isoDate();
  input.setAttribute('aria-label', 'Date');
  p.el.replaceChildren(input);
  p.place(editor.view.coordsAtPos(at) as DOMRect);
  const done = (v: string) => {
    p.onClose = undefined;
    p.close();
    if (v) editor.chain().focus().insertContentAt(at, v).run(); else editor.commands.focus();
  };
  input.addEventListener('change', () => done(input.value));
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || (e.key !== 'Escape' && e.key !== 'Enter')) return;
    e.preventDefault();
    e.stopPropagation();
    done(e.key === 'Enter' ? input.value : '');
  });
  input.addEventListener('blur', () => setTimeout(() => p.close('outside'), 0));
  input.focus({ preventScroll: true });
}

export const dateExtension = () => inlineSuggestion<DateChoice>({
  name: 'datePicker',
  char: '@',
  label: 'Date',
  items: (q) => filterItems(CHOICES, q),
  row: (c) => ({ title: c.title, hint: c.days === undefined ? '' : isoDate(c.days), icon: c.days === undefined ? '▦' : '◷' }),
  apply: (editor, at, c) => {
    if (c.days === undefined) pickDate(editor, at);
    else editor.chain().focus().insertContentAt(at, isoDate(c.days)).run();
  },
});
