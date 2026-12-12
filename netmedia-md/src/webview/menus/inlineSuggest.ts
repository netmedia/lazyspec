// Shared wiring for the inline word-start pickers (":" emoji, "@" date): one Suggestion + the shared Popup.
// Guards: only at a word start (allowedPrefixes), never in code blocks, inline code or links; hidden while there are no items.
import { Extension } from '@tiptap/core';
import type { Editor, Range } from '@tiptap/core';
import Suggestion, { exitSuggestion } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import { Popup } from './popup';
import type { PopItem } from './popup';

/** False inside a code block, inline code or a link: pickers must not fire there. */
export function plainTextAt(state: EditorState, from: number, to: number): boolean {
  if (state.doc.resolve(from).parent.type.spec.code) return false;
  const { code, link } = state.schema.marks;
  return !(code && state.doc.rangeHasMark(from, to, code)) && !(link && state.doc.rangeHasMark(from, to, link));
}

interface Spec<T> {
  name: string;
  char: string;
  label: string;
  /** Items for the query typed after `char`; empty hides the popup. */
  items(query: string): T[];
  row(t: T): Omit<PopItem, 'run'>;
  /** Called with the trigger range already deleted. */
  apply(editor: Editor, at: number, t: T): void;
}

export function inlineSuggestion<T>(s: Spec<T>): Extension {
  const key = new PluginKey(s.name);
  return Extension.create({
    name: s.name,
    addProseMirrorPlugins() {
      return [
        Suggestion<T, T>({
          editor: this.editor,
          pluginKey: key,
          char: s.char,
          allowedPrefixes: [' '],
          allow: ({ state, range }) => plainTextAt(state, range.from, range.to),
          items: ({ query }) => s.items(query),
          command: ({ editor, range, props }: { editor: Editor; range: Range; props: T }) => {
            editor.chain().focus().deleteRange(range).run();
            s.apply(editor, range.from, props);
          },
          render: () => {
            let pop: Popup | undefined;
            const show = (p: { items: T[]; command: (t: T) => void; clientRect?: (() => DOMRect | null) | null }) => {
              if (!pop) return;
              pop.el.style.display = p.items.length ? '' : 'none';
              pop.setItems(p.items.map((t) => ({ ...s.row(t), run: () => p.command(t) })));
              const r = p.clientRect?.();
              if (r) pop.place(r);
            };
            return {
              onStart: (p) => {
                pop = new Popup('md-slash md-inline', 'listbox', s.label, {
                  anchorInput: p.editor.view.dom,
                  onClose: (reason) => { if (reason === 'outside') exitSuggestion(p.editor.view, key); },
                });
                show(p);
              },
              onUpdate: show,
              onKeyDown: ({ event }) => {
                if (!pop || pop.el.style.display === 'none' || event.isComposing) return false;
                if (event.key === 'Tab') { exitSuggestion(this.editor.view, key); return true; }
                return pop.key(event);
              },
              onExit: () => { pop?.close(); pop = undefined; },
            };
          },
        }),
      ];
    },
  });
}
