// One "rendered block" UX for mermaid diagrams (kept generic: a spec picks the node type and renderer) (editor-only; display never touches the source):
//   only the rendered view is shown; the block's markdown is never opened inside the page (user, 2026-11-25): a click
//   only focuses the drawing, arrow keys move past the block, a caret that lands inside is moved out, and Source opens the
//   whole document's markdown beside at this block (`spec.showSource`). A render error stays visible under the last drawing.
// Optional visual mode (`spec.visual`, mermaid flowcharts): an "Edit …" action beside Zoom opens an editor inside the block;
//   each visual edit replaces the block's text in ONE transaction (history gives ⌘Z/⇧⌘Z); Done/Escape returns to the rendered view.
//   Preview and visual editing share one viewport and one rendered drawing.
// `render` fills a fresh detached element with the sanitized Mermaid SVG
// and returns the error message, or null on success. It may be async; stale results are dropped.
import { NodeSelection, Plugin, PluginKey, Selection } from '@tiptap/pm/state';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { closeHistory, redo, undo } from '@tiptap/pm/history';
import type { EditorState } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import { openMermaidViewer, renderedDiagram } from './mermaidViewer';
import { Minimap } from './minimap';
import { installNextViewer, nextMode } from './nextViewer';
import type { Palette } from '../diagram/shapes/families';
import { inDiagramTab, leaveSuper } from '../diagram/superEdit';
import { lazyRenderer } from './lazyRender';
import { DiagramZoom } from './diagramZoom';
import { dockDiagramCanvas } from '../diagram/canvas/docked';
import { installPreviewDock } from './previewDock';
import { responsiveDiagramActions } from './responsiveActions';
import { copyDiagramButton } from './copyDiagramImage';
import { svg } from '../menus/popup';

type Result = string | null;
type Artwork = { svg: SVGSVGElement; text: string };

function iconAction(button: HTMLButtonElement, label: string, icon: SVGElement) {
  button.title = label;
  button.setAttribute('aria-label', label);
  button.replaceChildren(icon);
}

/** Source: the document's markdown beside the netmedia.md editor, at this block. */
function sourceAction(button: HTMLButtonElement) {
  iconAction(button, 'Source', svg('m8 6-6 6 6 6', 'm16 6 6 6-6 6', 'm14 4-4 16'));
  button.title = 'Show the markdown of this document beside, at this diagram';
}


function diagnosticSummary(error: string, source: string): string {
  const line = /\b(?:parse|lexical) error on line (\d+)/i.exec(error)?.[1];
  if (line) {
    // Mermaid can report an appended style or EOF line beyond the authored source.
    return Number(line) > source.split('\n').length
      ? 'Could not render diagram. Check the end of the diagram in Source.'
      : `Could not render diagram. Check line ${line} in Source.`;
  }
  if (/^No diagram type detected/i.test(error)) return 'Choose a Mermaid diagram type in Source.';
  const firstLine = error.split('\n', 1)[0].trim();
  return firstLine && firstLine.length <= 120 ? firstLine : 'Could not render diagram. Check the Source.';
}

/** An editor mounted inside a block in visual mode (diagram/editor.ts). */
export interface VisualEditor {
  dom: HTMLElement;
  /** The block text changed from outside (undo, source); never writes. */
  setText(text: string): void;
  focus(): void;
  /** Suspend geometry-dependent actions while the new source renders. */
  setArtworkPending?(): void;
  /** Finish a focused field before an intentional mode change. */
  finishEditing?(): void;
  /** Prepare to replace the SVG, then bind editing to the new render. */
  beforeArtworkChange(): void;
  artworkChanged(error: string | null): void;
  destroy(): void;
}
/** What the block offers its visual editor. */
export interface VisualControl {
  dockInspector?: boolean;
  copyImage?: HTMLButtonElement;
  zoomControls?: HTMLElement;
  fitBounds?(bounds: DOMRect): void;
  /** Replace the block text in one transaction (a user edit). */
  onText(text: string): void;
  undo(): void;
  redo(): void;
  /** Back to the rendered view. */
  done(): void;
  /** Back to the source at its remembered caret. */
  source(): void;
}
interface VisualSpec {
  /** Button text and accessible name, e.g. "Edit diagram". */
  label: string;
  /** Only blocks this accepts get the button (and can be opened by `event`). */
  available(node: PMNode): boolean;
  open(text: string, ctl: VisualControl, viewport: HTMLDivElement, select?: string | null): VisualEditor;
  /** DOM event on the block that opens visual mode (`detail.select`), e.g. after the "/" menu inserted it. */
  event?: string;
  /** Open this block somewhere else instead (its own diagram tab); true when it did. `force`: the user asked for the tab. */
  redirect?(node: PMNode, doc: PMNode, pos: number, force: boolean): boolean;
}
interface PreviewSpec {
  /** Plugin key and CSS prefix, e.g. `mermaid` → `.md-mermaid-block`. */
  name: string;
  /** Node type the view replaces (`rawBlock`, `codeBlock`). */
  type: string;
  matches(node: PMNode): boolean;
  render(el: HTMLElement, node: PMNode, previous?: Artwork): Promise<Result> | Result;
  /** Decorate the source `<pre>`/`<code>` (data-raw, data-lang…). */
  source?(pre: HTMLElement, code: HTMLElement, node: PMNode): void;
  /** Delay re-renders while typing (ms); the first render is immediate. */
  debounce?: number;
  showSource(pos: number): void;
  /** Instant feedback before a re-render: patch the current drawing for a text change it can show (e.g. a renamed step). */
  patch?(artwork: HTMLElement, before: string, after: string): void;
  renderAs?(node: PMNode, palette: Palette): Promise<SVGSVGElement | null>;
  visual?: VisualSpec;
}

interface PreviewBlock {
  plugin: Plugin;
  refresh(): void;
}

export function previewBlock(spec: PreviewSpec): PreviewBlock {
  const views = new Set<BlockView>();
  const lazy = lazyRenderer<BlockView>(); // near the viewport first, the rest in idle time (preview/lazyRender.ts)
  const active = new WeakMap<EditorView, BlockView>();
  const cls = `md-${spec.name}`;

  class BlockView implements NodeView {
    dom = document.createElement('div');
    contentDOM: HTMLElement;
    private surface = document.createElement('div');
    private out = document.createElement('div');
    private stage = document.createElement('div');
    private artwork = document.createElement('div');
    private zoomView = new DiagramZoom({
      viewport: this.out,
      artwork: () => renderedDiagram(this.dom),
      size: (scale) => {
        const image = renderedDiagram(this.dom);
        const width = image && scale !== null ? image.viewBox.baseVal.width * scale : null;
        this.out.classList.toggle('md-diagram-scaled', width !== null);
        if (width === null) this.stage.style.removeProperty('--diagram-scaled-width');
        else this.stage.style.setProperty('--diagram-scaled-width', `${width}px`);
        if (image) image.style.width = width === null ? '' : `${width}px`;
        if (width === null) this.out.scrollLeft = this.out.scrollTop = 0;
        requestAnimationFrame(() => this.minimap?.update());
      },
      pan: (dx, dy) => this.out.scrollBy({ left: dx, top: dy, behavior: 'instant' }),
    });
    private previewZoom = this.zoomView.controls();
    private events = new AbortController();
    private minimap = new Minimap(this.out, () => renderedDiagram(this.dom), this.events.signal, () => true, true);
    private editingZoom: HTMLElement | null = null;
    private msg = document.createElement('div');
    private detail = document.createElement('span');
    private diagnostics = document.createElement('details');
    private rawError = document.createElement('div');
    private actions = document.createElement('div');
    private updateDock = installPreviewDock(this.dom, this.actions, this.events.signal);
    private tools?: ReturnType<typeof responsiveDiagramActions>;
    private stale = document.createElement('span');
    private seq = 0;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private artworkText: string | null = null;
    private editBtn: HTMLButtonElement | null = null;
    private sourceBtn = document.createElement('button');
    private zoom = document.createElement('button');
    private copyImage = copyDiagramButton(() => renderedDiagram(this.dom));
    private visualBox: HTMLElement | null = null;
    private undockCanvas?: () => void;
    private visual: VisualEditor | null = null;
    private error: Result = null;
    constructor(private node: PMNode, private view: EditorView, private getPos: () => number | undefined) {
      const pre = document.createElement('pre');
      this.contentDOM = pre.appendChild(document.createElement('code'));
      spec.source?.(pre, this.contentDOM, node);
      this.dom.className = `md-preview-block ${cls}-block`;
      this.surface.className = 'md-preview-surface';
      this.out.className = `md-preview-render ${cls}-render`;
      this.artwork.className = 'md-preview-artwork';
      this.stage.className = 'md-preview-stage';
      this.stage.append(this.artwork);
      this.out.append(this.stage);
      this.previewZoom.hidden = true;
      this.surface.append(this.out, this.minimap.dom);
      this.msg.className = 'md-preview-msg';
      this.msg.dataset.pending = '';
      const status = document.createElement('div');
      status.setAttribute('role', 'status');
      status.append(this.detail, this.stale);
      this.detail.textContent = 'Rendering diagram…';
      const summary = document.createElement('summary');
      summary.textContent = 'Details';
      summary.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
      });
      this.diagnostics.className = 'md-preview-diagnostics';
      this.diagnostics.hidden = true;
      this.rawError.className = 'md-preview-raw-error';
      this.diagnostics.append(summary, this.rawError);
      this.msg.append(status, this.diagnostics);
      this.actions.className = 'md-preview-actions';
      this.actions.setAttribute('role', 'group');
      this.actions.setAttribute('aria-label', 'Diagram actions');
      this.stale.className = 'md-preview-stale-label';
      this.stale.textContent = 'Showing last successful render';
      this.stale.hidden = true;
      const zoom = this.zoom;
      zoom.type = 'button';
      zoom.className = 'md-diagram-button md-preview-zoom';
      iconAction(zoom, 'Zoom diagram', svg('M10.5 4a6.5 6.5 0 1 0 0 13 6.5 6.5 0 0 0 0-13Z', 'm16 16 4 4', 'M8 10.5h5', 'M10.5 8v5'));
      zoom.hidden = true;
      zoom.setAttribute('aria-haspopup', 'dialog');
      zoom.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
      });
      zoom.addEventListener('click', () => {
        const svg = renderedDiagram(this.dom);
        if (svg) openMermaidViewer(svg, () => {
          if (this.visual) { this.visual.focus(); return; }
          const visible = [zoom, this.editBtn, this.sourceBtn].find(button => button?.getClientRects().length);
          if (visible) visible.focus({ preventScroll: true }); else this.view.focus();
        }, { rerender: spec.renderAs && ((p) => spec.renderAs!(this.node, p)) });
      });
      this.sourceBtn.type = 'button';
      this.sourceBtn.className = 'md-diagram-button md-preview-source';
      sourceAction(this.sourceBtn);
      this.sourceBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
      });
      this.sourceBtn.addEventListener('click', () => this.openSource());
      this.actions.append(this.sourceBtn, this.previewZoom);
      const visual = spec.visual;
      if (visual) {
        const edit = this.editBtn = document.createElement('button');
        edit.type = 'button';
        edit.className = 'md-diagram-button md-preview-edit';
        iconAction(edit, visual.label, svg('m4 16-1 5 5-1L20 8l-4-4L4 16Z', 'm14 6 4 4'));
        edit.hidden = !visual.available(node);
        edit.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
        });
        edit.addEventListener('click', () => this.openVisual(undefined, true));
        this.dom.addEventListener('md-diagram-tab', () => {
          if (visual.redirect?.(this.node, this.view.state.doc, this.getPos() ?? 0, true)) this.closeVisual();
        });
        if (visual.event) this.dom.addEventListener(visual.event, (e) => this.openVisual((e as CustomEvent<{ select?: string | null }>).detail?.select));
      }
      this.copyImage.hidden = true;
      this.actions.append(...(this.editBtn ? [this.editBtn] : []), this.copyImage, zoom);
      this.tools = responsiveDiagramActions(this.actions, this.dom, [this.sourceBtn, this.previewZoom, this.copyImage],
        item => item !== this.sourceBtn || !zoom.hidden, 275, 12, this.events.signal);
      for (const el of [this.out, this.msg, this.actions]) el.contentEditable = 'false';
      const focusDrawing = () => { if (this.out.tabIndex >= 0) this.out.focus({ preventScroll: true }); };
      this.out.addEventListener('mousedown', (e) => {
        if (this.visual) return;
        e.preventDefault();
        if (!nextMode()) focusDrawing(); // Next viewer: a press that does not become a drag (nextViewer.ts)
      });
      installNextViewer(this.out, this.events.signal, focusDrawing, () => !this.visual);
      window.addEventListener('md-settings', () => this.minimap.update(), { signal: this.events.signal });
      this.dom.append(this.actions, pre, this.surface);
      (inDiagramTab() ? this.surface : this.dom).append(this.msg);
      views.add(this);
      lazy.watch(this);
      if (this.revealed) this.show();
    }
    revealed = !lazy.on;
    reveal() {
      if (this.revealed) return;
      this.revealed = true;
      lazy.forget(this);
      this.show();
    }
    show(delay = 0) {
      if (!this.revealed) return;
      clearTimeout(this.timer);
      this.timer = undefined;
      const seq = ++this.seq;
      if (delay) { this.timer = setTimeout(() => this.show(), delay); return; }
      const node = this.node;
      const el = document.createElement('div');
      const svg = this.visual ? renderedDiagram(this.dom) : null;
      const previous = svg && this.artworkText !== null ? { svg, text: this.artworkText } : undefined;
      const done = (err: Result) => { if (seq === this.seq) this.apply(el, node, err); };
      let r: Promise<Result> | Result;
      try { r = spec.render(el, node, previous); } catch (e) { r = e instanceof Error ? e.message : String(e); }
      if (r instanceof Promise) r.then(done, (e) => done(e instanceof Error ? e.message : String(e)));
      else done(r);
    }
    private apply(el: HTMLElement, node: PMNode, err: Result) {
      if (this.error !== err) this.diagnostics.open = false;
      this.error = err;
      this.msg.hidden = !err;
      delete this.msg.dataset.pending;
      this.diagnostics.hidden = !err;
      this.detail.textContent = err ? diagnosticSummary(err, node.textContent) : '';
      this.rawError.textContent = err ?? '';
      this.stale.hidden = !err || this.artworkText === null;
      if (!err) {
        this.visual?.beforeArtworkChange();
        this.artwork.replaceChildren(...el.childNodes);
        this.artworkText = node.textContent;
      } else this.visual?.setArtworkPending?.();
      const svg = renderedDiagram(this.dom);
      const box = svg?.viewBox.baseVal;
      this.dom.classList.toggle('md-mermaid-landscape', !!box && box.width >= box.height * 1.25 && box.width > this.dom.clientWidth);
      this.zoom.hidden = this.previewZoom.hidden = this.copyImage.hidden = !svg;
      this.tools?.refresh();
      this.updateDock();
      this.zoomView.refresh();
      this.minimap.update();
      if (svg && !this.visual) this.enablePreviewFocus();
      this.visual?.artworkChanged(err);
    }
    get editingVisually() { return !!this.visual; }
    openVisual(select?: string | null, user = false) {
      if (!this.view.editable) return;
      this.reveal();
      const visual = spec.visual;
      if (!visual || !visual.available(this.node)) return;
      if (this.visual) { this.visual.focus(); return; }
      if (user && visual.redirect?.(this.node, this.view.state.doc, this.getPos() ?? 0, false)) return;
      this.keepBlockInView(() => {
        active.get(this.view)?.closeVisual();
        this.mountVisual(visual, select);
      });
    }

    private mountVisual(visual: VisualSpec, select?: string | null) {
      const box = this.visualBox = document.createElement('div');
      box.className = 'md-preview-visual';
      box.contentEditable = 'false';
      const dock = document.body.classList.contains('md-embedded') && spec.name === 'mermaid';
      this.editingZoom = this.zoomView.controls();
      this.visual = visual.open(this.node.textContent, {
        dockInspector: dock,
        zoomControls: this.editingZoom, fitBounds: bounds => this.zoomView.fitBounds(bounds),
        copyImage: copyDiagramButton(() => renderedDiagram(this.dom), () => getComputedStyle(this.surface).backgroundColor),
        onText: (text) => this.replaceText(text),
        undo: () => { undo(this.view.state, this.view.dispatch); },
        redo: () => { redo(this.view.state, this.view.dispatch); },
        done: () => {
          if (inDiagramTab()) this.visual?.finishEditing?.(); else this.openPreview();
          this.dom.dispatchEvent(new Event('md-diagram-done', { bubbles: true }));
        },
        source: () => this.openSource(),
      }, this.out, select);
      box.append(this.visual.dom);
      this.surface.append(box);
      if (dock) {
        this.undockCanvas = dockDiagramCanvas(this.surface, this.visual.dom, this.out, this.minimap.dom, () => this.minimap.update());
      }
      active.set(this.view, this);
      this.dom.classList.add('md-preview-visual-mode');
      this.updateDock();
      requestAnimationFrame(() => this.minimap.update());
      this.view.dom.dispatchEvent(new Event('md-diagram-mode'));
      if (this.artworkText !== this.node.textContent || this.error) this.visual.setArtworkPending?.();
      if (this.artworkText === this.node.textContent || this.error) this.visual.artworkChanged(this.error);
      if (this.timer !== undefined) this.show();
      this.visual.focus();
    }
    closeVisual(commit = true) {
      if (!this.visual) return;
      if (commit) this.visual.finishEditing?.();
      this.visual.destroy();
      this.visual = null;
      if (this.editingZoom) this.zoomView.removeControls(this.editingZoom);
      this.editingZoom = null;
      if (renderedDiagram(this.dom)) this.enablePreviewFocus();
      this.undockCanvas?.();
      this.undockCanvas = undefined;
      this.visualBox?.remove();
      this.visualBox = null;
      leaveSuper(this.dom);
      active.delete(this.view);
      this.dom.classList.remove('md-preview-visual-mode');
      this.updateDock();
      this.minimap.update();
      this.view.dom.dispatchEvent(new Event('md-diagram-mode'));
    }
    private enablePreviewFocus() {
      this.out.tabIndex = 0;
      this.out.setAttribute('role', 'region');
      this.out.setAttribute('aria-label', 'Mermaid preview. Space and drag pans, plus and minus zoom, zero fits.');
    }

    private keepBlockInView(change: () => void) {
      const top = this.dom.getBoundingClientRect().top;
      change();
      const after = this.dom.getBoundingClientRect();
      const anchor = after.height + top <= 0 ? 0 : top;
      const delta = after.top - anchor;
      if (Math.abs(delta) >= 1) window.scrollBy({ top: delta, behavior: 'instant' });
    }

    private openSource() {
      if (inDiagramTab()) this.visual?.finishEditing?.(); else this.closeVisual();
      const pos = this.getPos();
      if (pos != null) spec.showSource(pos);
    }

    private openPreview(button = this.editBtn && !this.editBtn.hidden ? this.editBtn : this.sourceBtn) {
      this.keepBlockInView(() => {
        this.closeVisual();
        (button.hidden ? this.sourceBtn : button).focus({ preventScroll: true });
      });
    }

    private replaceText(text: string) {
      const pos = this.getPos();
      if (pos == null || text === this.node.textContent) return;
      const tr = this.view.state.tr.insertText(text, pos + 1, pos + this.node.nodeSize - 1);
      this.view.dispatch(closeHistory(tr));
    }
    sync(_state: EditorState) {
      this.dom.classList.remove('editing');
    }
    update(node: PMNode) {
      if (node.type !== this.node.type || !spec.matches(node)) return false;
      const changed = node.textContent !== this.node.textContent;
      this.node = node;
      if (this.editBtn) this.editBtn.hidden = !spec.visual!.available(node);
      this.updateDock();
      if (changed) {
        if (this.artworkText !== null) spec.patch?.(this.artwork, this.artworkText, node.textContent); // what is drawn → the new text
        this.visual?.setArtworkPending?.();
        this.visual?.setText(node.textContent);
        this.show(this.visual ? 0 : spec.debounce);
      }
      return true;
    }
    ignoreMutation(m: MutationRecord | { type: 'selection'; target: Node }) {
      return m.type !== 'selection' && !this.contentDOM.contains(m.target);
    }
    stopEvent(e: Event) {
      const t = e.target as Node;
      return this.out.contains(t) || this.actions.contains(t) || this.msg.contains(t) ||
        this.minimap.dom.contains(t) || !!this.visualBox?.contains(t);
    }
    refresh() { this.show(); }
    destroy() {
      clearTimeout(this.timer);
      this.seq++;
      this.closeVisual(false);
      this.zoomView.destroy();
      this.events.abort();
      lazy.forget(this);
      views.delete(this);
    }
  }

  function arrowIntoBlock(view: EditorView, e: KeyboardEvent): boolean {
    const dir = ({ ArrowDown: 'down', ArrowRight: 'right', ArrowUp: 'up', ArrowLeft: 'left' } as const)[e.key as 'ArrowDown'];
    if (!dir || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey || !view.state.selection.empty || !view.endOfTextblock(dir)) return false;
    const { $head } = view.state.selection;
    if (!$head.parent.isTextblock || $head.depth < 1) return false;
    const fwd = dir === 'down' || dir === 'right';
    const $b = view.state.doc.resolve(fwd ? $head.after() : $head.before());
    const next = fwd ? $b.nodeAfter : $b.nodeBefore;
    if (!next || next.type.name !== spec.type || !spec.matches(next)) return false;
    // step over the diagram (never into its markdown): the next text position past it, else the block itself
    const past = fwd ? $b.pos + next.nodeSize : $b.pos - next.nodeSize;
    const $past = view.state.doc.resolve(past);
    const found = Selection.findFrom($past, fwd ? 1 : -1, true);
    const outside = found && !(found.$head.parent.type.name === spec.type && spec.matches(found.$head.parent)) ? found : null;
    const gap = !outside && !$past.parent.inlineContent ? new GapCursor($past) : null;
    if (!outside && !gap) return false;
    view.dispatch(view.state.tr.setSelection(outside ?? gap!).scrollIntoView());
    return true;
  }

  function keepCaretOut(state: EditorState): Selection | null {
    const { $head, empty } = state.selection;
    if (state.selection instanceof NodeSelection) return null;
    for (let d = $head.depth; d > 0; d--) {
      const node = $head.node(d);
      if (node.type.name !== spec.type || !spec.matches(node)) continue;
      const before = $head.before(d), after = $head.after(d);
      const ok = (sel: Selection | null) => sel && !(sel.$head.parent.type.name === spec.type && spec.matches(sel.$head.parent)) ? sel : null;
      // never a selection of the whole block: that would let the browser drag it and fight the canvas gestures
      const $after = state.doc.resolve(after);
      return ok(Selection.findFrom($after, 1, true)) ?? ok(Selection.findFrom(state.doc.resolve(before), -1, true))
        ?? (empty && !$after.parent.inlineContent ? new GapCursor($after) : null);
    }
    return null;
  }

  const plugin = new Plugin({
    key: new PluginKey(`${spec.name}Preview`),
    appendTransaction: (trs, _old, state) => {
      if (!trs.some((tr) => tr.selectionSet || tr.docChanged)) return null;
      if ([...views].some((v) => v.editingVisually)) return null; // the visual editor owns the block (no markdown shown)
      const moved = keepCaretOut(state);
      return moved ? state.tr.setSelection(moved).setMeta('addToHistory', false) : null;
    },
    props: {
      nodeViews: {
        // Returning null keeps the node's default rendering for sources this spec does not handle.
        [spec.type]: (node, view, getPos) => (spec.matches(node) ? new BlockView(node, view, getPos) : (null as unknown as NodeView)),
      },
      handleKeyDown: arrowIntoBlock,
    },
    view: (v) => {
      for (const b of views) b.sync(v.state);
      const finish = () => active.get(v)?.closeVisual();
      v.dom.addEventListener('md-end-diagram-edit', finish);
      return {
        update: (view) => { for (const b of views) b.sync(view.state); },
        destroy: () => v.dom.removeEventListener('md-end-diagram-edit', finish),
      };
    },
  });
  return { plugin, refresh: () => { for (const b of views) b.refresh(); } };
}
