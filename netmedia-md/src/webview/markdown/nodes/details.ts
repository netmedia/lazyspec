// `<details><summary>…</summary> … </details>` as an editable collapsible block (/toggle): the details / detailsSummary
// / detailsContent nodes, their markdown tokenizer + serializer, the chevron node view (view-only collapsed state, never
// written to the document), the summary keys, and insertToggle() for the "/" menu.
import { Extension, Node, mergeAttributes } from '@tiptap/core';
import type { Editor, JSONContent } from '@tiptap/core';
import { Plugin, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorState } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { insertPoint } from '@tiptap/pm/transform';

// ── markdown ─────────────────────────────────────────────────────────────────────────────────────────────────────────
// Recognised (anything else stays rawBlock): a `<details>` / `<details open>` line, a single-line `<summary>…</summary>`
// (on the next line or right after the opening tag), the markdown body, and a `</details>` line that closes it at the
// body's top level. A nested `<details>` the tokenizer can't take as a whole (malformed) makes the outer one raw too.
/** Opening tag + summary line. Groups: 1 = ` open`, 2 = summary source. */
const HEAD = /^ {0,3}<details([ \t]+open)?[ \t]*>[ \t]*(?:\n[ \t]*)?<summary>([^\n]*?)<\/summary>[ \t]*(?:\n|$)/i;
const CLOSE = /^ {0,3}<\/details>[ \t]*(?:\n|$)/i;
const OPEN_LINE = /^ {0,3}<details(?:[\s>]|$)/i;
const START = /(^|\n) {0,3}<details(?:[ \t]+open)?[ \t]*>/i;

interface DetailsToken { type: 'details'; raw: string; open: boolean; summary: string; tokens: Tok[] }

/**
 * Offset in `rest` of the `</details>` line that closes a details opened just before it: details lines nest, fenced
 * code is skipped. -1 when there is none.
 */
function matchingClose(rest: string): number {
  let depth = 1;
  let fence = '';
  let off = 0;
  for (const line of rest.split('\n')) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && /^ {0,3}[`~]+[ \t]*$/.test(line)) fence = '';
    } else if (f) fence = f[1];
    else if (OPEN_LINE.test(line)) depth++;
    else if (CLOSE.test(line) && --depth === 0) return off;
    off += line.length + 1;
  }
  return -1;
}

/** marked block tokenizer body; `blockTokens` lexes with the active lexer (inline content is filled in later). */
export function tokenizeDetails(src: string, blockTokens: (s: string) => Tok[]): DetailsToken | undefined {
  const head = HEAD.exec(src);
  if (!head || /<\/?summary\b/i.test(head[2])) return undefined;
  const rest = src.slice(head[0].length);
  const at = matchingClose(rest);
  if (at < 0) return undefined;
  const closeLine = CLOSE.exec(rest.slice(at))![0];
  // The matched `</details>` line closes it even where markdown would read it as a lazy continuation (a browser does too).
  const tokens = blockTokens(rest.slice(0, at));
  if (strayTag(tokens)) return undefined;
  return { type: 'details', raw: head[0] + rest.slice(0, at + closeLine.length), open: !!head[1], summary: head[2], tokens };
}

type Tok = { type: string; raw: string; tokens?: Tok[]; items?: Tok[] };
/** A block-level details tag left in the body (a malformed nested toggle): the outer one stays raw as well. */
const strayTag = (tokens: Tok[]): boolean =>
  tokens.some((t) => t.type !== 'details' && ((t.type === 'html' && /<\/?details\b/i.test(t.raw)) || strayTag(t.tokens ?? []) || strayTag(t.items ?? [])));

const INLINE = new Set(['text', 'image', 'rawInline', 'hardBreak']);
/** Runs of bare inline nodes at block level (a lone image line) → paragraphs, as markdown.ts does for the doc. */
function wrapInlines(nodes: JSONContent[]): JSONContent[] {
  const out: JSONContent[] = [];
  let run: JSONContent[] | undefined;
  for (const n of nodes) {
    if (!INLINE.has(n.type ?? '')) { run = undefined; out.push(n); continue; }
    if (!run) out.push({ type: 'paragraph', content: (run = []) });
    run.push(n);
  }
  return out;
}

// ── nodes ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export const DetailsSummary = Node.create({
  name: 'detailsSummary',
  content: 'inline*',
  defining: true,
  isolating: true,
  selectable: false,
  parseHTML: () => [{ tag: 'div[data-details-summary]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-details-summary': '', class: 'md-details-summary' }), 0],
  renderMarkdown: (node: any, h: any) => h.renderChildren(node.content ?? []),
});

export const DetailsContent = Node.create({
  name: 'detailsContent',
  content: 'block+',
  defining: true,
  isolating: true,
  selectable: false,
  parseHTML: () => [{ tag: 'div[data-details-content]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-details-content': '', class: 'md-details-content' }), 0],
  // Empty paragraphs are dropped: a blank line inside the body is not a block.
  renderMarkdown: (node: any, h: any) =>
    (node.content ?? []).map((c: any, i: number) => String(h.renderChild(c, i)).replace(/^\n+|\n+$/g, '')).filter((s: string) => s.trim() !== '').join('\n\n'),
});

export const Details = Node.create({
  name: 'details',
  group: 'block',
  content: 'detailsSummary detailsContent',
  defining: true,
  isolating: true,
  addAttributes: () => ({
    open: { default: false, parseHTML: (el) => el.hasAttribute('data-open'), renderHTML: (a) => (a.open ? { 'data-open': '' } : {}) },
  }),
  parseHTML: () => [{ tag: 'div[data-details]' }],
  renderHTML: ({ HTMLAttributes }) => ['div', mergeAttributes(HTMLAttributes, { 'data-details': '', class: 'md-details' }), 0],
  markdownTokenName: 'details',
  markdownTokenizer: {
    name: 'details',
    level: 'block',
    start: (src: string) => {
      const m = START.exec(src);
      return m ? m.index + (m[1] ? 1 : 0) : -1;
    },
    tokenize: (src: string, _tokens: unknown, h: any) => tokenizeDetails(src, h.blockTokens) as any,
  },
  parseMarkdown: (token: any, h: any) => {
    const summary = h.parseInline(h.tokenizeInline(String(token.summary ?? '')));
    const body = wrapInlines(h.parseChildren(token.tokens ?? []));
    return {
      type: 'details',
      attrs: { open: !!token.open },
      content: [
        { type: 'detailsSummary', content: summary },
        { type: 'detailsContent', content: body.length ? body : [{ type: 'paragraph' }] },
      ],
    };
  },
  renderMarkdown: (node: any, h: any) => {
    const [s, c] = node.content ?? [];
    const summary = s ? h.renderChild(s, 0) : '';
    const body = c ? h.renderChild(c, 1) : '';
    return `<details${node.attrs?.open ? ' open' : ''}>\n<summary>${summary}</summary>\n\n${body ? `${body}\n\n` : ''}</details>`;
  },
  addNodeView: () => ({ node, view, getPos }) => new DetailsView(node, view, getPos as () => number | undefined),
});

// ── view-only collapsed state ────────────────────────────────────────────────────────────────────────────────────────
const views = new WeakMap<Element, DetailsView>();
/** Node views created while this is set start expanded (a toggle the user just inserted). */
let expandNew = false;

function chevronIcon(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('width', '20');
  svg.setAttribute('height', '20');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', 'M8 5.5 12.5 10 8 14.5');
  p.setAttribute('fill', 'none');
  p.setAttribute('stroke', 'currentColor');
  p.setAttribute('stroke-width', '1.75');
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.append(p);
  return svg;
}

class DetailsView implements NodeView {
  dom = document.createElement('div');
  contentDOM = document.createElement('div');
  private button = document.createElement('button');
  collapsed: boolean;

  constructor(private node: PMNode, private view: EditorView, private getPos: () => number | undefined) {
    this.collapsed = !(node.attrs.open || expandNew);
    this.dom.className = 'md-details';
    this.dom.setAttribute('data-details', '');
    this.contentDOM.className = 'md-details-main';
    this.button.type = 'button';
    this.button.className = 'md-details-chevron';
    this.button.contentEditable = 'false';
    this.button.append(chevronIcon());
    this.button.addEventListener('mousedown', (e) => e.preventDefault()); // keep the caret where it is
    this.button.addEventListener('click', (e) => { e.preventDefault(); this.toggle(); });
    this.button.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault(); // handled: sync.ts stops it before VS Code sees it
      this.toggle();
    });
    this.dom.append(this.button, this.contentDOM);
    views.set(this.dom, this);
    this.render();
  }

  private render() {
    this.dom.toggleAttribute('data-collapsed', this.collapsed);
    this.button.setAttribute('aria-expanded', String(!this.collapsed));
    this.button.setAttribute('aria-label', this.collapsed ? 'Expand' : 'Collapse');
    this.button.title = this.collapsed ? 'Expand' : 'Collapse';
  }

  setCollapsed(collapsed: boolean) {
    if (collapsed === this.collapsed) return;
    this.collapsed = collapsed;
    this.render();
    const pos = this.getPos();
    if (!collapsed || pos === undefined) return;
    // The caret can't stay in a hidden body: move it to the end of the summary (a selection-only transaction).
    const { state } = this.view;
    const { from, to } = state.selection;
    const bodyFrom = pos + 1 + this.node.child(0).nodeSize;
    if (to > bodyFrom && from < pos + this.node.nodeSize) {
      const end = bodyFrom - 1;
      this.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, end)));
    }
  }

  toggle() { this.setCollapsed(!this.collapsed); }

  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    this.node = node;
    return true;
  }

  stopEvent(e: Event) { return this.button.contains(e.target as globalThis.Node); }

  ignoreMutation(m: { type: string; target: globalThis.Node }) {
    if (m.type === 'selection') return false;
    return !this.contentDOM.contains(m.target);
  }

  destroy() { views.delete(this.dom); }
}

/** The node view of the details node at `pos`, if rendered. */
const viewAt = (view: EditorView, pos: number) => {
  const dom = view.nodeDOM(pos);
  return dom instanceof Element ? views.get(dom) : undefined;
};

// Reveal the enclosing sections before a heading link moves the caret into their body.
export function revealDetailsAt(view: EditorView, pos: number) {
  const at = view.state.doc.resolve(pos);
  for (let depth = 2; depth <= at.depth; depth++) {
    if (at.node(depth).type.name === 'detailsContent') viewAt(view, at.before(depth - 1))?.setCollapsed(false);
  }
}

/** Innermost collapsed details whose body holds `pos`: its position, or -1. */
function hiddenBy(view: EditorView, state: EditorState, pos: number): number {
  const $p = state.doc.resolve(pos);
  let hit = -1;
  for (let d = $p.depth; d > 0; d--) {
    if ($p.node(d).type.name !== 'detailsContent') continue;
    const at = $p.before(d - 1);
    if (viewAt(view, at)?.collapsed) hit = at; // keep going: the outermost collapsed one wins
  }
  return hit;
}

/** A suggestion menu (`/`, `:`, `@`) is open: Enter belongs to it. */
const suggesting = (state: EditorState) =>
  state.plugins.some((p) => {
    const s = p.getState(state) as { active?: unknown; range?: unknown } | undefined;
    return !!s && typeof s === 'object' && s.active === true && 'range' in s;
  });

/** Summary textblock holding an empty text selection: its depth, else -1. */
function inSummary(state: EditorState): number {
  const { selection: s } = state;
  if (!(s instanceof TextSelection) || !s.empty) return -1;
  return s.$from.parent.type.name === 'detailsSummary' ? s.$from.depth : -1;
}

export const DetailsKeys = Extension.create({
  name: 'detailsKeys',
  priority: 300, // before BlockKeys (200), StarterKit and the suggestion menus (they are skipped explicitly)

  addKeyboardShortcuts() {
    const e: Editor = this.editor;
    return {
      // End of summary → into the body (expanding it); in the middle, the rest of the line becomes the body's first block.
      Enter: () => {
        const d = inSummary(e.state);
        if (d < 0 || suggesting(e.state)) return false;
        const { state } = e;
        const $p = state.selection.$from;
        const detailsPos = $p.before(d - 1);
        viewAt(e.view, detailsPos)?.setCollapsed(false);
        const bodyStart = $p.after(d) + 1; // inside detailsContent
        const first = state.doc.nodeAt(bodyStart);
        const tail = $p.parent.content.cut($p.parentOffset);
        const tr = state.tr;
        if (tail.size === 0 && first?.type.name === 'paragraph' && first.content.size === 0) {
          tr.setSelection(TextSelection.create(tr.doc, bodyStart + 1));
        } else {
          const b = bodyStart - ($p.end() - $p.pos);
          tr.delete($p.pos, $p.end()).insert(b, state.schema.nodes.paragraph.create(null, tail));
          tr.setSelection(TextSelection.create(tr.doc, b + 1));
        }
        e.view.dispatch(tr.scrollIntoView());
        return true;
      },
      'Shift-Enter': () => inSummary(e.state) >= 0 && !suggesting(e.state), // the summary is one line
      // Start of summary → unwrap: the summary (if any) becomes a paragraph followed by the body blocks.
      Backspace: () => {
        const d = inSummary(e.state);
        if (d < 0 || e.state.selection.$from.parentOffset !== 0) return false;
        const { state } = e;
        const $p = state.selection.$from;
        const from = $p.before(d - 1);
        const details = $p.node(d - 1);
        const summary = details.child(0);
        const blocks: PMNode[] = [];
        if (summary.content.size) blocks.push(state.schema.nodes.paragraph.create(null, summary.content));
        details.child(1).forEach((b) => { if (!(b.type.name === 'paragraph' && b.content.size === 0 && blocks.length)) blocks.push(b); });
        if (!blocks.length) blocks.push(state.schema.nodes.paragraph.create());
        const tr = state.tr.replaceWith(from, from + details.nodeSize, blocks);
        tr.setSelection(Selection.near(tr.doc.resolve(from + 1)));
        e.view.dispatch(tr.scrollIntoView());
        return true;
      },
    };
  },

  addProseMirrorPlugins() {
    // Keep the caret out of collapsed bodies: forward motion skips past the toggle, backward lands on its summary.
    let last = -1;
    return [
      new Plugin({
        view: () => ({
          update: (view) => {
            const { state } = view;
            const head = state.selection.head;
            const prev = last;
            last = head;
            if (!view.editable || !state.selection.empty) return;
            const at = hiddenBy(view, state, head);
            if (at < 0) return;
            const node = state.doc.nodeAt(at)!;
            const summaryEnd = TextSelection.create(state.doc, at + node.child(0).nodeSize);
            let sel: Selection = summaryEnd;
            if (prev >= 0 && head > prev) { // moving forward: past the toggle, unless nothing visible follows it
              const after = Selection.near(state.doc.resolve(at + node.nodeSize), 1);
              if (after.from >= at + node.nodeSize && hiddenBy(view, state, after.head) < 0) sel = after;
            }
            last = sel.head;
            view.dispatch(state.tr.setSelection(sel).scrollIntoView());
          },
        }),
      }),
    ];
  },
});

/** Insert a toggle at `at` (replacing the empty block there), summary "Toggle" selected, body one empty paragraph. */
export function insertToggle(editor: Editor, at: number): void {
  const { state } = editor;
  const { schema } = state;
  const node = schema.nodes.details.create(null, [
    schema.nodes.detailsSummary.create(null, schema.text('Toggle')),
    schema.nodes.detailsContent.create(null, schema.nodes.paragraph.create()),
  ]);
  const $at = state.doc.resolve(Math.min(at, state.doc.content.size));
  const tb = $at.parent;
  let tr = state.tr;
  let pos: number;
  const d = $at.depth;
  if (d > 0 && tb.isTextblock && tb.content.size === 0 && $at.node(d - 1).canReplaceWith($at.index(d - 1), $at.index(d - 1) + 1, node.type)) {
    pos = $at.before(d);
    tr = tr.replaceWith(pos, $at.after(d), node);
  } else {
    const p = insertPoint(state.doc, d > 0 ? $at.after(d) : at, node.type);
    if (p == null) return;
    pos = p;
    tr = tr.insert(pos, node);
  }
  tr.setSelection(TextSelection.create(tr.doc, pos + 2, pos + 2 + 'Toggle'.length));
  expandNew = true;
  try {
    editor.view.dispatch(tr.scrollIntoView());
  } finally {
    expandNew = false;
  }
  editor.view.focus();
}
