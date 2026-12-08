// The inline suggestion widget, shared by a review (every suggestion) and live mode (the finding at the caret or under the
// pointer): the replacement in "inserted" style right after the struck original, then ✓ Accept and ✕ Dismiss as small
// icon buttons. A widget DECORATION (display only, never in the document); labels via textContent only. The buttons never
// take focus from the text (mousedown is cancelled), and a key they handle stops in the webview (the sync.ts rule).
import { Decoration } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import { el, svg } from '../menus/popup';
import { describe, findingOf, kindClass, kindLabel, show } from './findings';
import type { Finding } from './findings';

export interface InlineActions {
  /** `near`: the widget's document position, to tell apart findings that share an id. */
  accept(view: EditorView, id: string, near: number): void;
  dismiss(view: EditorView, id: string, near: number): void;
}

const ICON_OK = () => svg('M5 12.5l4.5 4.5L19 7.5');
const ICON_NO = () => svg('M7 7l10 10', 'M17 7L7 17');

function button(cls: string, label: string, icon: SVGElement, run: () => void): HTMLButtonElement {
  const b = el('button', `md-croat-act ${cls}`);
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.title = label;
  b.append(icon);
  b.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
  b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); run(); });
  b.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    e.stopPropagation();
    run();
  });
  return b;
}

/** The widget's DOM for one finding. */
export function widgetDom(f: Finding, view: EditorView, near: () => number | undefined, act: InlineActions): HTMLElement {
  const w = el('span', `md-croat-w md-croat-${kindClass(f.kind)}${f.review ? ' md-croat-w-review' : ''}`);
  w.contentEditable = 'false';
  w.dataset.croat = f.id;
  w.title = kindLabel(f.kind);
  const what = describe(f);
  if (f.replacement !== undefined) {
    if (f.replacement !== '') w.append(el('ins', 'md-croat-new', show(f.replacement)));
    w.append(button('md-croat-ok', `Accept: ${what}`, ICON_OK(), () => { const p = near(); if (p !== undefined) act.accept(view, f.id, p); }));
  } else if (f.suggestion) {
    w.append(el('span', 'md-croat-alt', `${f.suggestion}?`));
  }
  w.append(button('md-croat-no', `Dismiss: ${what}`, ICON_NO(), () => { const p = near(); if (p !== undefined) act.dismiss(view, f.id, p); }));
  return w;
}

/** The widget decoration for a finding decoration: after the original (or before the character an insertion precedes). */
export function widgetFor(d: Decoration, act: InlineActions): Decoration {
  const f = findingOf(d)!;
  const start = f.insert === 'start';
  return Decoration.widget(start ? d.from : d.to, (view: EditorView, getPos) => widgetDom(f, view, getPos, act), {
    key: `croat:${f.id}:${f.review ? 'r' : 'l'}`,
    side: start ? -1 : 1,
    ignoreSelection: true,
    stopEvent: () => true, // clicks and keys inside the widget are its own; ProseMirror leaves the selection alone
  });
}
