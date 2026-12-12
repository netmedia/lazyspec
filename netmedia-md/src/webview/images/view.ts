// Images in the editor (display only; the markdown source stays the single source of truth): the node view for
// markdown images and raw `<img>` HTML (rawInline, or a rawBlock holding one tag), and the ImageView extension that
// wires it to the toolbar Controller. Raw HTML is parsed with a strict whitelist (imgTag.ts), never via innerHTML.
import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView, NodeView } from '@tiptap/pm/view';
import type { ImageBridge } from '../bridge';
import { resolveSrc } from '../markdown/nodes/images';
import { el } from '../menus/popup';
import { brokenPlaceholder } from './broken';
import { safeDim } from './imgTag';
import { dragResize } from './resize';
import { targetOf } from './targets';
import type { Target } from './targets';
import { Controller } from './toolbar';

class ImageNodeView implements NodeView {
  dom: HTMLElement;
  private box = el('span', 'md-img');
  private img = document.createElement('img');
  private handle = el('span', 'md-img-resize');
  private broken: HTMLElement | null = null;
  private t: Target;

  constructor(node: PMNode, private view: EditorView, private getPos: () => number | undefined, private ctl: Controller) {
    this.t = targetOf(node, 0)!;
    this.dom = this.t.kind === 'block' ? el('div', 'md-img-block') : this.box;
    if (this.dom !== this.box) this.dom.append(this.box);
    this.handle.setAttribute('aria-hidden', 'true');
    this.handle.title = 'Drag to resize';
    this.box.append(this.img, this.handle);
    this.img.draggable = false;
    this.img.addEventListener('error', () => this.showBroken());
    this.img.addEventListener('load', () => this.hideBroken());
    this.img.addEventListener('dblclick', (e) => {
      if (!this.view.editable) return;
      e.preventDefault();
      this.ctl.open(this.t);
    });
    this.box.addEventListener('mousedown', (e) => this.select(e));
    this.handle.addEventListener('pointerdown', (e) => this.drag(e));
    this.render();
  }

  private render() {
    const t = this.t;
    const src = resolveSrc(t.src);
    if (this.img.getAttribute('src') !== src) { this.hideBroken(); this.img.src = src; }
    this.img.alt = t.alt;
    if (document.body.hasAttribute('data-md-illustration-captions')) {
      const caption = /\/illustrations\/[a-z0-9-]+\.svg$/i.test(t.src) ? t.alt : '';
      if (caption) this.box.setAttribute('data-md-image-caption', caption);
      else this.box.removeAttribute('data-md-image-caption');
    }
    if (t.title) this.img.title = t.title; else this.img.removeAttribute('title');
    for (const d of ['width', 'height'] as const) {
      const v = safeDim(t[d]);
      if (v) this.img.setAttribute(d, v); else this.img.removeAttribute(d);
    }
    this.img.style.width = '';
  }

  private select(e: MouseEvent) {
    if (!this.view.editable || e.button !== 0 || this.handle.contains(e.target as Node) || (e.target as HTMLElement).closest('button')) return;
    e.preventDefault();
    const pos = this.getPos();
    if (pos == null) return;
    this.view.dispatch(this.view.state.tr.setSelection(NodeSelection.create(this.view.state.doc, pos)));
    this.view.focus();
  }

  private drag(e: PointerEvent) {
    if (!this.view.editable || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const maxW = Math.max(16, this.view.dom.clientWidth);
    dragResize(e, { img: this.img, box: this.box, handle: this.handle, maxW }, () => this.ctl.place(), (w, startW) => {
      const pos = this.getPos();
      if (pos == null || Math.round(w) === Math.round(startW) || !this.ctl.resize(pos, w)) this.img.style.width = '';
    });
  }

  private showBroken() {
    if (this.broken) return;
    this.broken = brokenPlaceholder(this.t, (relink) => {
      const pos = this.getPos();
      if (pos == null) return;
      this.ctl.replace({ ...this.t, pos }, relink.getBoundingClientRect());
    });
    this.box.classList.add('md-img-is-broken');
    this.box.insertBefore(this.broken, this.img);
  }
  private hideBroken() {
    this.broken?.remove();
    this.broken = null;
    this.box.classList.remove('md-img-is-broken');
  }

  update(node: PMNode) {
    const t = targetOf(node, 0);
    if (!t || t.kind !== this.t.kind) return false;
    this.t = t;
    this.render();
    return true;
  }
  selectNode() { this.box.classList.add('md-img-on'); }
  deselectNode() { this.box.classList.remove('md-img-on'); }
  stopEvent(e: Event) {
    const tgt = e.target as Node;
    return this.handle.contains(tgt) || !!this.broken?.querySelector('button')?.contains(tgt);
  }
  ignoreMutation() { return true; }
}

const imageKey = new PluginKey('imageView');
const controllers = new WeakMap<Editor, Controller>();
const scrollHooked = new WeakSet<Controller>();

export const ImageView = Extension.create<{ bridge: ImageBridge | null }>({
  name: 'imageView',
  priority: 250, // before BlockKeys (Enter on a selected image opens the toolbar)
  addOptions: () => ({ bridge: null }),
  addProseMirrorPlugins() {
    const editor = this.editor;
    const bridge = this.options.bridge;
    if (!bridge) return [];
    // Tiptap may build the plugin list more than once: one toolbar per editor
    let ctl = controllers.get(editor);
    if (!ctl) controllers.set(editor, (ctl = new Controller(editor, bridge)));
    const c = ctl;
    // Images, plus raw `<img>` HTML (rawInline/rawBlock); any other raw node returns null and keeps its default rendering.
    const imageView = (node: PMNode, view: EditorView, getPos: () => number | undefined): NodeView =>
      (targetOf(node, 0) ? new ImageNodeView(node, view, getPos, c) : null) as NodeView;
    const plugin: Plugin = new Plugin({
      key: imageKey,
      props: {
        nodeViews: { image: imageView, rawInline: imageView, rawBlock: imageView },
        handleKeyDown: (_view, e) => {
          if (!c.selected()) return false;
          if (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey) return c.focusBar();
          if (e.key === 'F10' && e.altKey) return c.focusBar();
          return false;
        },
        handleDOMEvents: {
          focus: () => { setTimeout(() => c.sync(), 0); return false; },
          blur: () => { setTimeout(() => c.sync(), 0); return false; },
        },
      },
      view: () => ({ update: () => c.sync() }),
    });
    if (!scrollHooked.has(c)) { scrollHooked.add(c); window.addEventListener('scroll', () => c.place(), { passive: true }); }
    return [plugin];
  },
});
