// Entry of the visual diagram editor for the preview integration (preview/mermaid.ts, menus/slash.ts): whether a block can be
// edited visually, the theme the renderer draws for, opening an editor for one block, and inserting a Mermaid starter from
// the "/" menu (a user action, so writing the new block is fine) into visual editing or live source editing.
import type { Editor } from '@tiptap/core';
import { Selection, TextSelection } from '@tiptap/pm/state';
import { insertPoint } from '@tiptap/pm/transform';
import { parseFlowchartCached } from './model/parse';
import type { DiagramTheme } from './model/types';
import { DiagramEditor } from './editor';
import type { DiagramHost } from './editor';
import type { VisualEditor } from '../preview/previewBlock';
import type { DiagramTemplate } from './panels/templates';
import { installSmart } from './smart/index';

export { DiagramEditor } from './editor';
export type { DiagramHost, RenderResult } from './editor';
export { STARTER, TEMPLATES, fence } from './panels/templates';
export type { DiagramTemplate } from './panels/templates';

/** Event a preview block listens for to open its visual editor (`detail.select`: step to select). */
export const OPEN_EVENT = 'md-diagram-open';

/** True when the block text is a flowchart inside the supported subset (model/). */
export const canEditVisually = (text: string) => parseFlowchartCached(text).ok;

/** The colour scheme from VS Code's body classes. */
export function diagramTheme(body: HTMLElement = document.body): DiagramTheme {
  const c = body.classList;
  if (c.contains('vscode-high-contrast') || c.contains('vscode-high-contrast-light')) return 'high-contrast';
  return c.contains('vscode-dark') ? 'dark' : 'light';
}

export function openDiagramEditor(text: string, host: DiagramHost, viewport: HTMLDivElement, select?: string | null): VisualEditor {
  const editor = new DiagramEditor(text, host, { viewport, select });
  installSmart(editor, { replaceText: text => host.onText(text) });
  return editor;
}

/** Insert a ```mermaid block from a template at `at` (replacing an empty paragraph) and open its editing mode. */
export function insertDiagram(editor: Editor, at: number, t: DiagramTemplate): boolean {
  const { state, view } = editor;
  const { schema } = state;
  const type = schema.nodes.codeBlock;
  if (!type) return false;
  const node = type.create({ language: 'mermaid' }, schema.text(t.text));
  const $at = state.doc.resolve(Math.min(at, state.doc.content.size));
  const d = $at.depth;
  const parent = $at.parent;
  let tr = state.tr;
  let pos: number;
  if (d > 0 && parent.isTextblock && parent.content.size === 0 && $at.node(d - 1).canReplaceWith($at.index(d - 1), $at.index(d - 1) + 1, type)) {
    pos = $at.before(d);
    tr = tr.replaceWith(pos, $at.after(d), node);
  } else {
    const p = insertPoint(state.doc, d > 0 ? $at.after(d) : at, type);
    if (p == null) return false;
    pos = p;
    tr = tr.insert(pos, node);
  }
  const visual = canEditVisually(t.text);
  const selection = visual
    ? Selection.near(tr.doc.resolve(Math.min(pos + node.nodeSize, tr.doc.content.size)), 1)
    : TextSelection.create(tr.doc, pos + 1 + t.text.indexOf('\n') + 1);
  view.dispatch(tr.setSelection(selection).scrollIntoView());
  if (visual) {
    const dom = view.nodeDOM(pos);
    if (dom instanceof HTMLElement) dom.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: { select: t.select ?? null } }));
  } else {
    view.focus();
    // other diagram types are written as text: in the document's markdown beside, never inside the page
    window.dispatchEvent(new CustomEvent('md-source-at', { detail: pos }));
  }
  return true;
}
