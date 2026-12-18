// Display-only decorations: GitHub alerts as callouts, footnote refs as superscripts, code block chrome (language name,
// Copy button, line numbers), <kbd> keys, labels on verbatim blocks and soft line breaks drawn as spaces.
// Kept as plugin state: a doc change maps the old set and re-decorates only the top-level blocks it touched.
// Also owns the DOM re-read parser that keeps those soft breaks `\n` while the user types (softBreakParser).
import { Extension } from '@tiptap/core';
import { DOMParser } from '@tiptap/pm/model';
import type { Node as PMNode, Schema } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import { codeBlockView, languageLabel } from './nodes/code';

/**
 * GitHub alerts (`> [!NOTE]` …) as styled callouts (role=note), footnote refs `[^1]` as superscripts,
 * and code blocks get a `data-lang` attribute for their language label. Display only: decorations never touch the document,
 * so the markdown round-trip is unaffected. The `[!` and `]` syntax is hidden; the kind shows as a label.
 */
const ALERT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i;
const FOOTREF = /\[\^[^\]\s]+\]/g;
const KBD_OPEN = /^<kbd>$/i, KBD_CLOSE = /^<\/kbd>$/i;

/** Copy button inside a code block (a widget: never part of the document). The webview posts the text to the host clipboard. */
function copyButton(view: EditorView, getPos: () => number | undefined): HTMLElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'md-copy';
  b.contentEditable = 'false';
  b.textContent = 'Copy';
  b.setAttribute('aria-label', 'Copy code');
  b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the caret where it is
  b.addEventListener('click', () => {
    const pos = getPos();
    if (pos === undefined) return;
    window.dispatchEvent(new CustomEvent('md-copy', { detail: view.state.doc.resolve(pos).parent.textContent }));
    b.textContent = 'Copied';
    setTimeout(() => (b.textContent = 'Copy'), 1500);
  });
  return b;
}

/** Line number gutter for a code block (shown only with mdEditor.codeLineNumbers, see code.css). */
function lineNumbers(count: number): HTMLElement {
  const g = document.createElement('span');
  g.className = 'md-lines';
  g.contentEditable = 'false';
  g.setAttribute('aria-hidden', 'true');
  g.textContent = Array.from({ length: count }, (_, i) => i + 1).join('\n');
  return g;
}

/** What a verbatim block holds, for its label. */
function rawLabel(text: string): string {
  const t = text.trimStart();
  if (t.startsWith('$$')) return 'Math · shown as written, saved unchanged';
  if (t.startsWith('[^')) return 'Footnote · shown as written, saved unchanged';
  if (/^\[[^\]]+\]:/.test(t)) return 'Link reference · saved unchanged';
  if (t.startsWith('<')) return 'HTML · shown as written, saved unchanged';
  return 'Shown as written, saved unchanged';
}

/** `<kbd>K</kbd>` (three inline nodes: raw tag, text, raw tag) → the text drawn as a key, the tags hidden. */
function kbd(block: PMNode, start: number, decos: Decoration[]) {
  let open = -1;
  block.forEach((child, offset) => {
    const at = start + offset;
    const html = child.type.name === 'rawInline' ? String(child.attrs.html ?? '') : '';
    if (KBD_OPEN.test(html)) open = at;
    else if (KBD_CLOSE.test(html) && open >= 0) {
      const from = open + 1;
      if (at > from) decos.push(Decoration.node(open, from, { class: 'md-kbd-tag' }), Decoration.inline(from, at, { class: 'md-kbd' }), Decoration.node(at, at + child.nodeSize, { class: 'md-kbd-tag' }));
      open = -1;
    } else if (!child.isText) open = -1;
  });
}

/**
 * A soft line break (a lone newline inside a paragraph of hard-wrapped source) stays `\n` in the text so saves keep the
 * wrapping, but renders as a space like every markdown renderer. The editor is `pre-wrap`, so the newline gets a span
 * that collapses it (`.md-softbreak` in document.css). Hard breaks (`two spaces` / `\` at line end) are <br> nodes.
 */
function softBreaks(text: string, pos: number, decos: Decoration[]) {
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) decos.push(Decoration.inline(pos + i, pos + i + 1, { class: 'md-softbreak' }));
}

/** Decorations for the nodes of `doc` in [from, to) (whole top-level blocks), appended to `decos`. */
function collect(doc: PMNode, from: number, to: number, decos: Decoration[]) {
  doc.nodesBetween(from, to, (node, pos, parent) => {
    if (node.isText) {
      if (parent?.type.spec.code) return false;
      softBreaks(node.text!, pos, decos);
      if (node.marks.some((m) => m.type.spec.code)) return false;
      for (const f of node.text!.matchAll(FOOTREF)) {
        const a = pos + f.index!, b = a + f[0].length;
        // superscript label like GitHub's footnote marker; the `[^` and `]` stay in the text but are hidden
        decos.push(Decoration.inline(a, b, { class: 'md-fnref' }), Decoration.inline(a, a + 2, { class: 'md-fnref-mark' }), Decoration.inline(b - 1, b, { class: 'md-fnref-mark' }));
      }
      return false;
    }
    if (node.type.name === 'codeBlock') {
      // Mermaid owns a custom preview wrapper. Other fences put the label on their own editor node view.
      if (String(node.attrs.language).trim().toLowerCase() === 'mermaid') decos.push(Decoration.node(pos, pos + node.nodeSize, { 'data-lang': languageLabel(String(node.attrs.language)) }));
      const lines = node.textContent.split('\n').length;
      decos.push(
        Decoration.widget(pos + 1, copyButton, { side: -1, key: 'copy', ignoreSelection: true, stopEvent: () => true }),
        Decoration.widget(pos + 1, () => lineNumbers(lines), { side: -1, key: `lines-${lines}`, ignoreSelection: true }),
      );
      return false;
    }
    if (node.type.name === 'rawBlock') {
      decos.push(Decoration.node(pos, pos + node.nodeSize, { 'data-label': rawLabel(node.textContent) }));
      return false;
    }
    if (node.isTextblock) kbd(node, pos + 1, decos);
    if (node.type.name !== 'blockquote') return true;
    const first = node.firstChild;
    const m = first?.type.name === 'paragraph' && first.firstChild?.isText ? ALERT.exec(first.textContent) : null;
    if (m) {
      const kind = m[1].toLowerCase();
      const at = pos + 2; // inside blockquote → inside its first paragraph
      decos.push(
        Decoration.node(pos, pos + node.nodeSize, { class: `md-alert md-alert-${kind}`, role: 'note', 'aria-label': kind[0].toUpperCase() + kind.slice(1) }),
        Decoration.inline(at, at + 2, { class: 'md-alert-syntax' }),
        Decoration.inline(at + 2, at + m[0].length - 1, { class: 'md-alert-label' }),
        Decoration.inline(at + m[0].length - 1, at + m[0].length, { class: 'md-alert-syntax' }),
      );
    }
    return true;
  });
}

/** Every decoration of `doc` (the full rebuild the incremental update must equal). */
export function fullDecorations(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  collect(doc, 0, doc.content.size, decos);
  return DecorationSet.create(doc, decos);
}

/** Top-level block ranges of `tr.doc` touched by the transaction, merged and in order. */
function touchedBlocks(tr: Transaction): [number, number][] {
  const doc = tr.doc;
  const spans: [number, number][] = [];
  tr.mapping.maps.forEach((map, i) => {
    const rest = tr.mapping.slice(i + 1);
    map.forEach((_oldFrom, _oldTo, from, to) => spans.push([rest.map(from, -1), rest.map(to, 1)]));
  });
  const out: [number, number][] = [];
  for (const [a, b] of spans.sort((x, y) => x[0] - y[0])) {
    const $a = doc.resolve(Math.max(0, Math.min(a, doc.content.size)));
    const $b = doc.resolve(Math.max(0, Math.min(b, doc.content.size)));
    const from = $a.depth ? $a.before(1) : $a.pos - ($a.nodeBefore?.nodeSize ?? 0);
    const to = $b.depth ? $b.after(1) : $b.pos + ($b.nodeAfter?.nodeSize ?? 0);
    const last = out[out.length - 1];
    if (last && from <= last[1]) last[1] = Math.max(last[1], to);
    else out.push([from, to]);
  }
  return out;
}

function updateDecorations(set: DecorationSet, tr: Transaction): DecorationSet {
  if (!tr.docChanged) return set;
  const blocks = touchedBlocks(tr);
  if (blocks.length === 1 && blocks[0][0] <= 0 && blocks[0][1] >= tr.doc.content.size) return fullDecorations(tr.doc); // e.g. setContent
  let next = set.map(tr.mapping, tr.doc);
  for (const [from, to] of blocks) {
    next = next.remove(next.find(from, to).filter((d) => d.from >= from && d.to <= to));
    const decos: Decoration[] = [];
    collect(tr.doc, from, to, decos);
    next = next.add(tr.doc, decos);
  }
  return next;
}

/**
 * ProseMirror re-reads the DOM the user typed into with `preserveWhitespace: true`, which turns every `\n` it meets into
 * the schema's linebreakReplacement (hardBreak): typing beside a soft break would save it as a hard break (`  \n`).
 * Editor DOM text holds `\n` only where the document has a soft break, so those re-reads keep newlines ("full").
 * Paste and drop go through parseSlice, so pasted HTML is parsed as before.
 */
export function softBreakParser(schema: Schema): DOMParser {
  const base = DOMParser.fromSchema(schema);
  const parser: DOMParser = Object.create(base);
  parser.parse = (dom, options) => base.parse(dom, options?.preserveWhitespace === true ? { ...options, preserveWhitespace: 'full' } : options);
  return parser;
}

export const alertsKey = new PluginKey<DecorationSet>('alerts');

export const Alerts = Extension.create({
  name: 'alerts',
  addProseMirrorPlugins() {
    return [
      new Plugin<DecorationSet>({
        key: alertsKey,
        state: {
          init: (_config, state) => fullDecorations(state.doc),
          apply: (tr, set) => updateDecorations(set, tr),
        },
        props: {
          decorations: state => alertsKey.getState(state), domParser: softBreakParser(this.editor.schema),
          nodeViews: { codeBlock: codeBlockView },
        },
      }),
    ];
  },
});
