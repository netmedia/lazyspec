// Image toolbar + actions (one Controller per editor): alt text, Replace…, Rename…, Open, Reveal, Copy path, Remove,
// Delete file…; each document mutation is one undo step and keeps the image selected while it exists.
import type { Editor } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
import type { EditorState, Transaction } from '@tiptap/pm/state';
import { closeHistory } from '@tiptap/pm/history';
import type { ImageBridge } from '../bridge';
import { el, svg } from '../menus/popup';
import { altFromName, renameSrc, sameFile } from './imgTag';
import { pickImage } from './picker';
import { RESIZE_HAZARD, resizeChange } from './resize';
import { allTargets, locate, setAttr, targetOf } from './targets';
import type { Target } from './targets';

const I = {
  open: () => svg('M14 4h6v6', 'M20 4l-9 9', 'M18 14v6H4V6h6'),
  reveal: () => svg('M3 6h6l2 2h10v11H3z'),
  copy: () => svg('M9 9h11v11H9z', 'M5 15H4V4h11v1'),
  remove: () => svg('M6 6l12 12', 'M18 6L6 18'),
  trash: () => svg('M4 7h16', 'M9 7V4h6v3', 'M6 7l1 13h10l1-13'),
};

export class Controller {
  bar = el('div', 'md-pop md-imgbar');
  private alt = el('input', 'md-input md-imgbar-alt');
  private altFor: Target | null = null;
  private note = el('span', 'md-imgbar-note');
  private noteTimer: ReturnType<typeof setTimeout> | undefined;
  private current: Target | null = null;
  constructor(private editor: Editor, private bridge: ImageBridge) {
    const b = this.bar;
    b.setAttribute('role', 'toolbar');
    b.setAttribute('aria-label', 'Image');
    b.hidden = true;
    this.alt.placeholder = 'Add alt text';
    this.alt.setAttribute('aria-label', 'Alt text (describes the image for screen readers)');
    this.alt.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') { e.preventDefault(); this.commitAlt(); this.editor.commands.focus(); }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.alt.value = this.altFor?.alt ?? '';
        b.classList.toggle('md-imgbar-noalt', !this.alt.value.trim());
        this.altFor = null;
        this.editor.commands.focus();
      }
    });
    this.alt.addEventListener('blur', () => this.commitAlt());
    this.alt.addEventListener('input', () => b.classList.toggle('md-imgbar-noalt', !this.alt.value.trim()));
    b.append(this.alt, el('span', 'md-sep'));
    const btn = (label: string, title: string, run: () => void, icon?: SVGElement, cls = '') => {
      const x = el('button', `md-btn ${cls}`, icon ? '' : label);
      x.type = 'button';
      x.title = title;
      x.setAttribute('aria-label', title);
      if (icon) x.append(icon);
      x.addEventListener('mousedown', (e) => e.preventDefault());
      x.addEventListener('click', run);
      b.append(x);
      return x;
    };
    btn('Replace…', 'Replace image…', () => this.replace());
    btn('Rename…', 'Rename file…', () => this.rename());
    btn('', 'Open in VS Code (double-click)', () => this.simple('open'), I.open());
    btn('', 'Reveal in file manager', () => this.simple('reveal'), I.reveal());
    btn('', 'Copy path', () => this.simple('copyPath'), I.copy());
    b.append(el('span', 'md-sep'));
    btn('', 'Remove from document', () => this.remove(), I.remove());
    btn('', 'Delete file…', () => this.deleteFile(), I.trash(), 'md-imgbar-danger');
    this.note.setAttribute('role', 'status');
    this.note.hidden = true;
    b.append(this.note);
    b.addEventListener('keydown', (e) => this.barKey(e));
    b.addEventListener('focusout', () => setTimeout(() => this.sync(), 0));
    document.body.append(b);
    window.addEventListener('resize', () => this.place());
  }

  private get view() { return this.editor.view; }

  /** Selected image, if the selection is a node selection on one. */
  selected(state: EditorState = this.view.state): Target | null {
    const s = state.selection;
    return s instanceof NodeSelection ? targetOf(s.node, s.from) : null;
  }

  sync() {
    const t = this.editor.isEditable ? this.selected() : null;
    const active = () => this.view.hasFocus() || this.bar.contains(document.activeElement);
    if (!t) { this.hide(); return; }
    // Focus moving editor → toolbar passes through <body> during blur: decide once it has landed.
    if (!active()) { setTimeout(() => { if (!active()) this.hide(); }, 0); if (this.bar.hidden) return; }
    this.current = t;
    this.bar.hidden = false;
    if (document.activeElement !== this.alt) { this.alt.value = t.alt; this.altFor = t; }
    this.bar.classList.toggle('md-imgbar-noalt', !this.alt.value.trim());
    this.place();
  }

  private hide() {
    if (this.bar.contains(document.activeElement)) return;
    this.bar.hidden = true;
    this.current = null;
  }

  place() {
    const t = this.current;
    if (!t || this.bar.hidden) return;
    const dom = this.view.nodeDOM(t.pos) as HTMLElement | null;
    const img = dom?.querySelector?.('img, .md-img-broken') as HTMLElement | null;
    const r = (img ?? dom)?.getBoundingClientRect();
    if (!r) return;
    const m = 8, gap = 6;
    const { offsetWidth: w, offsetHeight: h } = this.bar;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    let top = r.bottom + gap;
    if (top + h > vh - m) top = Math.max(m, r.top - gap - h);
    if (top + h > vh - m) top = Math.max(m, Math.min(r.top + gap, vh - h - m)); // tall image: float over it
    const left = Math.max(m, Math.min(r.left, vw - w - m));
    this.bar.style.left = `${left + window.scrollX}px`;
    this.bar.style.top = `${top + window.scrollY}px`;
  }

  focusBar() {
    this.sync();
    if (this.bar.hidden) return false;
    this.alt.focus();
    this.alt.select();
    return true;
  }

  private barKey(e: KeyboardEvent) {
    if (e.isComposing || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); this.editor.commands.focus(); return; }
    if (e.target === this.alt || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const items = Array.from(this.bar.querySelectorAll<HTMLElement>('input, button'));
    const i = items.indexOf(e.target as HTMLElement);
    e.preventDefault();
    e.stopPropagation();
    items[(i + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length]?.focus();
  }

  /** One undo step per mutation; keeps the image selected when it still exists. */
  private apply(fn: (tr: Transaction) => number | null) {
    const tr = closeHistory(this.view.state.tr);
    const keep = fn(tr);
    if (!tr.docChanged) return;
    if (keep !== null) try { tr.setSelection(NodeSelection.create(tr.doc, keep)); } catch { /* not selectable */ }
    this.view.dispatch(tr.scrollIntoView());
  }

  private commitAlt() {
    const was = this.altFor;
    this.altFor = null;
    if (!was) return;
    const t = locate(this.view.state, was.pos, was.src);
    const v = this.alt.value.trim();
    if (!t || v === t.alt) return;
    this.apply((tr) => { setAttr(tr, t, 'alt', v); return t.pos; });
  }

  private setSrc(at: Target, src: string, alt?: string) {
    const t = locate(this.view.state, at.pos, at.src);
    if (!t) return;
    this.apply((tr) => {
      setAttr(tr, t, 'src', src);
      if (alt && !t.alt) setAttr(tr, targetOf(tr.doc.nodeAt(t.pos), t.pos)!, 'alt', alt);
      return t.pos;
    });
  }

  /** Replace… / Relink…: the picker; "Upload from computer…" = host dialog that copies into assets. */
  replace(target = this.current, anchor?: DOMRect) {
    if (!target) return;
    const t = target;
    const dom = this.view.nodeDOM(t.pos) as HTMLElement | null;
    pickImage({
      anchor: anchor ?? (!this.bar.hidden ? this.bar.getBoundingClientRect() : dom?.getBoundingClientRect() ?? new DOMRect(8, 8, 0, 0)),
      title: 'Replace image',
      list: () => this.bridge.listImages(),
      choose: (img) => { this.setSrc(t, img.href, altFromName(img.title)); this.view.focus(); },
      upload: () => {
        this.view.focus();
        void this.bridge.action('replace', t.src).then((r) => { if (r.src) this.setSrc(t, r.src); });
      },
      onCancel: () => this.view.focus(),
    });
  }

  /** Short message in the toolbar (role=status, read by screen readers). */
  private notify(msg: string) {
    this.note.textContent = msg;
    this.note.hidden = false;
    this.place();
    clearTimeout(this.noteTimer);
    this.noteTimer = setTimeout(() => { this.note.hidden = true; this.note.textContent = ''; this.place(); }, 6000);
  }

  private async rename() {
    const t = this.current;
    if (!t) return;
    const r = await this.bridge.action('rename', t.src);
    this.view.focus();
    if (!r.src) return;
    const seg = r.src.replace(/[?#].*$/, '');
    let name = seg.slice(seg.lastIndexOf('/') + 1);
    try { name = decodeURIComponent(name); } catch { /* as returned */ }
    // every image and link in the document pointing at the same file, however its path is spelled;
    // each keeps its own style. Images last first so earlier positions stay valid (raw blocks change size).
    this.apply((tr) => {
      for (const x of allTargets(tr.doc).filter((x) => sameFile(x.src, t.src)).reverse()) setAttr(tr, x, 'src', renameSrc(x.src, name));
      const linkType = tr.doc.type.schema.marks.link;
      const hits: { from: number; to: number; attrs: Record<string, unknown> }[] = [];
      tr.doc.descendants((node, pos) => {
        const m = node.marks.find((k) => k.type === linkType && typeof k.attrs.href === 'string' && sameFile(k.attrs.href, t.src));
        if (m) hits.push({ from: pos, to: pos + node.nodeSize, attrs: { ...m.attrs, href: renameSrc(String(m.attrs.href), name) } });
      });
      for (const h of hits) tr.addMark(h.from, h.to, linkType.create(h.attrs));
      return t.pos;
    });
  }

  private simple(a: 'open' | 'reveal' | 'copyPath') {
    const t = this.current;
    if (t) void this.bridge.action(a, t.src);
  }
  open(t: Target) { void this.bridge.action('open', t.src); }

  private remove(t = this.current) {
    if (!t) return;
    const x = locate(this.view.state, t.pos, t.src);
    if (!x) return;
    this.apply((tr) => { tr.delete(x.pos, x.pos + x.node.nodeSize); return null; });
    this.view.focus();
  }

  private async deleteFile() {
    const t = this.current;
    if (!t) return;
    const r = await this.bridge.action('deleteFile', t.src);
    this.view.focus();
    if (r.cancelled) return;
    // the file is gone: remove every image in this document that showed it (one undo step)
    this.apply((tr) => {
      for (const x of allTargets(tr.doc).filter((x) => sameFile(x.src, t.src)).reverse()) tr.delete(x.pos, x.pos + x.node.nodeSize);
      return null;
    });
  }

  /** Resize handle released: width in CSS px. */
  resize(pos: number, width: number): boolean {
    const change = resizeChange(this.view.state, pos, width);
    if (!change) return false;
    if (change === 'hazard') { this.notify(RESIZE_HAZARD); return false; }
    this.apply(change);
    return true;
  }
}
