// askUrl: the link box (linkPrompt.ts) anchored at an editor's selection (window.prompt is unavailable in webviews),
// with this page's headings for "#" and focus returned to the editor.
import type { Editor } from '@tiptap/core';
import type { LinkTarget } from '../../protocol';
import { collectHeadings } from '../outline/headings';
import { openLinkPrompt } from './linkPrompt';

export { openLinkPrompt } from './linkPrompt';
export type { LinkPromptHandle, LinkPromptOptions, PromptTarget } from './linkPrompt';

export interface AskOptions {
  /** Project files to suggest (asked from the host once per box). */
  targets?: () => Promise<LinkTarget[]>;
  /** Kind listed first at equal match: pages for links, images for an image box. */
  prefer?: 'page' | 'image';
}

/** Small floating input anchored at the selection; `done(null)` on Esc or blur. */
export function askUrl(editor: Editor, placeholder: string, initial: string, done: (v: string | null) => void, opts: AskOptions = {}) {
  return openLinkPrompt({
    anchorRect: editor.view.coordsAtPos(editor.state.selection.from),
    placeholder,
    initial,
    targets: opts.targets,
    prefer: opts.prefer,
    headings: () => collectHeadings(editor.state.doc).map((h) => ({ text: h.text, slug: h.slug, level: h.level })),
    restoreFocus: () => editor.view.focus(),
    done: (v) => done(v),
  });
}
