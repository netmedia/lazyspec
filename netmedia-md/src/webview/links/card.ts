// Link hover card: hover a link ~300 ms and a small dialog shows where it points (page title and snippet, web host, anchor
// state, mail address) with Open / Edit / Copy / Remove, and "Fix link…" suggestions when a local target is missing.
// Display only: the document changes only when the user picks Edit, Remove or a fix, and then through one link-mark edit.
// Hosts that opt in to follow mode (followsLinks) also get click-to-follow and ⌘/Ctrl-click / long press to edit.
import { Extension, getMarkRange, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { LinkInfo } from '../../protocol';
import { getLinkInfo, listLinkTargets, listPages, post } from '../bridge';
import { askUrl, openLinkPrompt } from '../menus/prompt';
import { el, svg } from '../menus/popup';
import { collectHeadings, goToHeading } from '../outline/headings';
import { toast } from '../toast';

export const OPEN_DELAY = 300;
export const CLOSE_DELAY = 250;

interface Target { from: number; to: number; href: string; attrs: Record<string, any> }

const ICONS = {
  open: svg('M15 3h6v6', 'M10 14 21 3', 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'),
  edit: svg('M12 20h9', 'M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z'),
  copy: svg('M9 9h11v11H9z', 'M5 15V5a1 1 0 0 1 1-1h10'),
  unlink: svg('M18.8 12.3l1.7-1.7a5 5 0 0 0-7-7l-1.7 1.7', 'M5.2 11.7l-1.7 1.7a5 5 0 0 0 7 7l1.7-1.7', 'M3 3l18 18'),
  file: svg('M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z', 'M14 3v5h5'),
  list: svg('M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'),
};
const icon = (k: keyof typeof ICONS) => ICONS[k].cloneNode(true) as SVGElement;

/** Opt-in for embedding hosts (mount option `linkClick: 'follow'`, i.e. data-md-link-click="follow" on the mount root):
 * a plain click or tap follows a link like on a published page, ⌘/Ctrl-click or a long press edits it. VS Code keeps
 * its rule (sync.ts: ⌘/Ctrl-click follows, a plain click places the caret). */
export const followsLinks = () => document.body?.dataset.mdLinkClick === 'follow';
export const LONG_PRESS = 500;

const isLocal = (href: string) => !!href && !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith('//') && !href.startsWith('#');

function targetOf(editor: Editor, a: Element): Target | undefined {
  const { view } = editor;
  const type = view.state.schema.marks.link;
  if (!type) return undefined;
  let pos: number;
  try { pos = view.posAtDOM(a, 0); } catch { return undefined; }
  const size = view.state.doc.content.size;
  for (const p of [pos + 1, pos]) {
    const $p = view.state.doc.resolve(Math.max(0, Math.min(p, size)));
    const mark = $p.marks().find((m) => m.type === type);
    const range = mark && getMarkRange($p, type);
    if (mark && range) return { from: range.from, to: range.to, href: String(mark.attrs.href ?? ''), attrs: mark.attrs };
  }
  return undefined;
}

/** Wire the card to an editor; returns a cleanup function. Exported for tests. */
export function attachLinkCard(editor: Editor): { close(): void; destroy(): void } {
  const dom = editor.view.dom as HTMLElement;
  let card: HTMLDivElement | undefined;
  let hovered: Element | undefined;
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let token = 0;

  const close = (restoreFocus = true) => {
    const focusWasInside = card?.contains(document.activeElement);
    token++;
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    card?.remove();
    card = undefined;
    hovered = undefined;
    if (restoreFocus && focusWasInside) editor.view.focus();
  };
  const scheduleClose = () => {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => { if (!card?.contains(document.activeElement)) close(); }, CLOSE_DELAY);
  };
  const keepOpen = () => clearTimeout(closeTimer);

  /** The hovered link is still exactly at t.from..t.to (an edit or an external update may have moved it meanwhile). */
  const still = (t: Target) => {
    const { doc, schema } = editor.state;
    if (t.from >= t.to || t.to > doc.content.size) return false;
    let ok = true;
    doc.nodesBetween(t.from, t.to, (n) => { if (n.isText && n.marks.find((m) => m.type === schema.marks.link)?.attrs.href !== t.href) ok = false; });
    return ok;
  };

  const apply = (t: Target, href: string | null) => {
    if (!still(t)) { close(); toast('The page changed. Hover the link and try again.'); return; }
    const { state, view } = editor;
    const type = state.schema.marks.link;
    let tr = state.tr.removeMark(t.from, t.to, type);
    if (href !== null) tr = tr.addMark(t.from, t.to, type.create({ ...t.attrs, href }));
    view.dispatch(tr);
    close();
  };

  const edit = (t: Target) => {
    close();
    const { view } = editor;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, t.from, t.to)));
    askUrl(editor, 'Search files, # heading, or paste a URL', t.href, (v) => {
      if (v !== null) apply(t, v === '' ? null : v);
      const { state } = editor; // the link was only selected to anchor the prompt: leave the caret after it
      editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, Math.min(t.to, state.doc.content.size))));
    }, { targets: listLinkTargets });
  };

  /** The link box on one link (⌘/Ctrl-click or long press in follow mode): edit the URL, pick a page, Remove link. */
  const editAt = (t: Target, a: Element) => {
    close();
    const { view } = editor;
    const anchor = a.getBoundingClientRect();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, t.from, t.to)));
    const caretAfter = () => {
      const { state } = editor;
      editor.view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, Math.min(t.to, state.doc.content.size))));
    };
    openLinkPrompt({
      anchorRect: anchor,
      placeholder: 'Search files, # heading, or paste a URL',
      initial: t.href,
      targets: listLinkTargets,
      headings: () => collectHeadings(editor.state.doc).map((h) => ({ text: h.text, slug: h.slug, level: h.level })),
      restoreFocus: () => editor.view.focus(),
      onRemove: () => { apply(t, null); caretAfter(); },
      done: (v) => { if (v !== null) apply(t, v === '' ? null : v); caretAfter(); },
    });
  };

  const follow = (href: string) => {
    close();
    if (href.startsWith('#')) { // same page: scroll, as anchors.ts does
      let slug = href.slice(1);
      try { slug = decodeURIComponent(slug); } catch { /* keep raw */ }
      const h = collectHeadings(editor.state.doc).find((x) => x.slug === slug.toLowerCase());
      if (h) goToHeading(editor.view, h);
      return;
    }
    window.dispatchEvent(new Event('md-flush')); // the host sees every edit before it decides whether to leave
    post({ type: 'openLink', href, sameTab: true });
  };

  const browse = (t: Target, anchor: DOMRect) => {
    close();
    openLinkPrompt({
      anchorRect: anchor,
      placeholder: 'Search pages…',
      label: 'Pick a page',
      targets: listPages,
      pickFirst: true,
      restoreFocus: () => editor.view.focus(),
      done: (href) => { if (href) apply(t, href); },
    });
  };

  const button = (label: string, ic: keyof typeof ICONS, run: () => void, cls = '') => {
    const b = el('button', `md-lc-btn ${cls}`.trim());
    b.type = 'button';
    b.append(icon(ic), el('span', '', label));
    b.addEventListener('mousedown', (e) => e.preventDefault()); // keep the editor selection
    b.addEventListener('click', run);
    return b;
  };

  const row = (title: string, detail: string | undefined, ic: keyof typeof ICONS, run: () => void) => {
    const b = el('button', 'md-lc-row');
    b.type = 'button';
    const tile = el('span', 'md-lc-ic');
    tile.append(icon(ic));
    tile.setAttribute('aria-hidden', 'true');
    const text = el('span', 'md-lc-rowtext');
    text.append(el('span', 'md-lc-rowtitle', title));
    if (detail) text.append(el('span', 'md-lc-rowdetail', detail));
    b.append(tile, text);
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', run);
    return b;
  };

  const build = (t: Target, info: LinkInfo, anchor: DOMRect): HTMLDivElement => {
    const c = el('div', 'md-pop md-linkcard');
    c.setAttribute('role', 'dialog');
    c.setAttribute('aria-label', 'Link');
    const missing = !info.exists && isLocal(t.href);
    const body = el('div', 'md-lc-body');
    if (missing) {
      body.append(el('div', 'md-lc-missing', 'File not found'), el('div', 'md-lc-detail', info.detail ?? t.href));
    } else if (info.kind === 'page' || info.kind === 'file') {
      body.append(el('div', 'md-lc-title', info.title ?? t.href), el('div', 'md-lc-detail', info.detail ?? t.href));
      if (info.snippet) body.append(el('div', 'md-lc-snippet', info.snippet));
    } else if (info.kind === 'web') {
      body.append(el('div', 'md-lc-title', info.title ?? t.href), el('div', 'md-lc-detail', info.detail ?? t.href));
    } else if (info.kind === 'anchor') {
      const slug = t.href.replace(/^#/, '');
      const found = collectHeadings(editor.state.doc).some((h) => h.slug === slug);
      body.append(el('div', 'md-lc-title', `#${slug}`), el('div', found ? 'md-lc-detail' : 'md-lc-missing', found ? 'Heading in this page' : 'Heading not found'));
    } else {
      body.append(el('div', 'md-lc-title', info.title ?? t.href.replace(/^mailto:/i, '')), el('div', 'md-lc-detail', 'Email address'));
    }
    const actions = el('div', 'md-lc-actions');
    actions.append(
      button('Open', 'open', () => {
        if (info.kind === 'anchor') {
          const h = collectHeadings(editor.state.doc).find((x) => x.slug === t.href.replace(/^#/, ''));
          close();
          if (h) goToHeading(editor.view, h);
        } else {
          close();
          post({ type: 'openLink', href: t.href });
        }
      }),
      button('Edit', 'edit', () => edit(t)),
      button('Copy', 'copy', () => { post({ type: 'copyText', text: t.href }); toast('Link copied'); close(); }),
      button('Remove', 'unlink', () => apply(t, null)),
    );
    c.append(body, actions);
    if (missing) {
      const fix = el('div', 'md-lc-fix');
      fix.append(el('div', 'md-lc-sec', 'Fix link…'));
      for (const s of info.suggestions ?? []) fix.append(row(s.title, s.detail, 'file', () => apply(t, s.href)));
      fix.append(row('Browse all pages…', undefined, 'list', () => browse(t, anchor)));
      c.append(fix);
    }
    c.addEventListener('mouseenter', keepOpen);
    c.addEventListener('mouseleave', scheduleClose);
    c.addEventListener('focusout', (e) => {
      if (e.relatedTarget instanceof Node && !c.contains(e.relatedTarget)) close(false);
    });
    return c;
  };

  const place = (c: HTMLElement, a: DOMRect) => {
    const gap = 6, m = 8;
    const { offsetWidth: w, offsetHeight: h } = c;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    let top = a.bottom + gap;
    if (top + h > vh - m && a.top - gap - h >= m) top = a.top - gap - h;
    top = Math.max(m, Math.min(top, vh - h - m));
    c.style.top = `${top + window.scrollY}px`;
    c.style.left = `${Math.max(m, Math.min(a.left, vw - w - m)) + window.scrollX}px`;
  };

  const show = async (a: Element, y: number, focus = false) => {
    if (!editor.isEditable) return;
    const t = targetOf(editor, a);
    if (!t?.href) return;
    const my = ++token;
    const info = await getLinkInfo(t.href);
    if (!editor.isEditable || my !== token || hovered !== a || !a.isConnected) return;
    const rects = [...a.getClientRects()];
    const r = rects.find((q) => y >= q.top && y <= q.bottom) ?? rects[0] ?? a.getBoundingClientRect();
    card?.remove();
    card = build(t, info, r as DOMRect);
    document.body.append(card);
    place(card, r as DOMRect);
    if (focus && editor.view.hasFocus()) card.querySelector('button')?.focus({ preventScroll: true });
  };

  const onOver = (e: MouseEvent) => {
    if (!editor.isEditable) return;
    const a = (e.target as Element | null)?.closest?.('a');
    if (!a || !dom.contains(a) || e.buttons) return;
    if (a === hovered) { keepOpen(); return; }
    close();
    hovered = a;
    const y = e.clientY;
    openTimer = setTimeout(() => void show(a, y), OPEN_DELAY);
  };
  const onOut = (e: MouseEvent) => {
    const a = (e.target as Element | null)?.closest?.('a');
    if (!a || a !== hovered) return;
    if (e.relatedTarget instanceof Node && (a.contains(e.relatedTarget) || card?.contains(e.relatedTarget))) return;
    scheduleClose();
  };
  const onKey = (e: KeyboardEvent) => {
    if (!editor.isEditable || e.defaultPrevented || e.isComposing) return;
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key === 'F10'
      && editor.view.hasFocus() && editor.state.selection.empty) {
      const { node } = editor.view.domAtPos(editor.state.selection.from);
      const a = (node instanceof Element ? node : node.parentElement)?.closest('a');
      if (a && dom.contains(a) && targetOf(editor, a)) {
        e.preventDefault();
        e.stopPropagation();
        close();
        hovered = a;
        void show(a, a.getBoundingClientRect().top, true);
        return;
      }
    }
    if (!card && !hovered) return;
    if (e.key === 'Escape' && card) { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.target === dom || dom.contains(e.target as Node)) close(); // typing
  };
  const onScroll = () => { if (card || hovered) close(); };

  // Follow mode. Capture on the editor DOM, so anchors.ts and sync.ts's page-level rule never see a link click.
  const linkAt = (e: Event) => {
    const a = (e.target as Element | null)?.closest?.('a');
    return a && dom.contains(a) ? a : undefined;
  };
  let pressTimer: ReturnType<typeof setTimeout> | undefined;
  let pressing = false; // a touch is down on a link and may become a long press
  let pressed = false; // a long press opened the link box: swallow the click that may follow it
  let pressAt = { x: 0, y: 0 };
  const endPress = () => { clearTimeout(pressTimer); pressing = false; };
  const onClick = (e: MouseEvent) => {
    if (!followsLinks() || e.button !== 0) return;
    const a = linkAt(e);
    const t = a && targetOf(editor, a);
    if (!a || !t?.href) return;
    e.preventDefault();
    e.stopPropagation();
    if (pressed) { pressed = false; return; }
    if (e.metaKey || e.ctrlKey) { if (editor.isEditable) editAt(t, a); return; }
    if (e.shiftKey || e.altKey || !editor.state.selection.empty) return; // extending or selecting text, not following
    follow(t.href);
  };
  const onPointerDown = (e: PointerEvent) => {
    endPress();
    pressed = false;
    if (!followsLinks() || e.pointerType === 'mouse' || !editor.isEditable) return;
    const a = linkAt(e);
    if (!a) return;
    pressing = true;
    pressAt = { x: e.clientX, y: e.clientY };
    pressTimer = setTimeout(() => {
      pressing = false;
      const t = a.isConnected ? targetOf(editor, a) : undefined;
      if (!t?.href) return;
      pressed = true;
      editAt(t, a);
    }, LONG_PRESS);
  };
  const onPointerMove = (e: PointerEvent) => {
    if (pressing && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > 10) endPress();
  };
  const onContextMenu = (e: MouseEvent) => { if (followsLinks() && linkAt(e) && (pressing || pressed)) e.preventDefault(); };
  if (followsLinks()) dom.style.setProperty('-webkit-touch-callout', 'none'); // no system link preview on a long press

  dom.addEventListener('click', onClick, true);
  dom.addEventListener('pointerdown', onPointerDown);
  dom.addEventListener('pointermove', onPointerMove);
  dom.addEventListener('pointerup', endPress);
  dom.addEventListener('pointercancel', endPress);
  dom.addEventListener('contextmenu', onContextMenu);

  dom.addEventListener('mouseover', onOver);
  dom.addEventListener('mouseout', onOut);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('scroll', onScroll, true);
  return {
    close,
    destroy() {
      close(false);
      endPress();
      dom.removeEventListener('click', onClick, true);
      dom.removeEventListener('pointerdown', onPointerDown);
      dom.removeEventListener('pointermove', onPointerMove);
      dom.removeEventListener('pointerup', endPress);
      dom.removeEventListener('pointercancel', endPress);
      dom.removeEventListener('contextmenu', onContextMenu);
      dom.removeEventListener('mouseover', onOver);
      dom.removeEventListener('mouseout', onOut);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', onScroll, true);
    },
  };
}

export const LinkCard = Extension.create({
  name: 'linkCard',
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [
      new Plugin({
        key: new PluginKey('linkCard'),
        view() {
          const card = attachLinkCard(editor);
          return { update: (v, prev) => { if (!v.editable || !v.state.doc.eq(prev.doc)) card.close(); }, destroy: () => card.destroy() };
        },
      }),
    ];
  },
});
