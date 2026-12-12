// One popup list for every menu: "/" commands, page picker, block menu, "Turn into".
// Vanilla DOM, labels via textContent only; keyboard: ↑/↓ wrap, Enter picks, Esc close.

export type Icon = string | Element;
export interface PopItem {
  title: string;
  id?: string;
  desc?: string;
  icon?: Icon;
  hint?: string;
  section?: string;
  /** Tints the icon (callout colours): adds `md-ic-<tone>`. */
  tone?: string;
  current?: boolean;
  struck?: boolean;
  checked?: boolean;
  radio?: boolean;
  /** Small horizontal tab instead of a full row; neighbours in one section share a line. `tip` is the tooltip and accessible name. */
  chip?: boolean;
  tip?: string;
  run: () => void;
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, text = ''): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  return e;
}

/** Tiny stroke icon from path data (24×24 viewBox). */
export function svg(...paths: string[]): SVGElement {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('aria-hidden', 'true');
  for (const d of paths) {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    s.append(p);
  }
  return s;
}

let uid = 0;
type CloseReason = 'dismiss' | 'escape' | 'tab' | 'outside';

export class Popup {
  readonly el: HTMLDivElement;
  readonly list: HTMLDivElement;
  input?: HTMLInputElement;
  private items: PopItem[] = [];
  private rows: HTMLElement[] = [];
  private sel = 0;
  private anchor?: DOMRect;
  private origin?: HTMLElement;
  private status = el('div', 'md-empty md-popup-status');

  constructor(cls: string, private role: 'listbox' | 'menu', label: string, opts: { input?: string; anchorInput?: HTMLElement; parent?: HTMLElement; onClose?: (reason: CloseReason) => void } = {}) {
    this.el = el('div', `md-pop md-list ${cls}`);
    this.list = el('div', 'md-list-body');
    this.list.setAttribute('role', role);
    this.list.setAttribute('aria-label', label);
    this.list.id = `md-list-${++uid}`;
    if (opts.input !== undefined) {
      this.input = el('input', 'md-input md-list-input');
      this.input.placeholder = opts.input;
      this.input.setAttribute('role', 'combobox');
      this.input.setAttribute('aria-controls', this.list.id);
      this.input.setAttribute('aria-expanded', 'true');
      this.input.setAttribute('aria-label', label);
      this.input.setAttribute('aria-autocomplete', 'list');
      this.el.append(this.input);
    } else if (!opts.anchorInput) {
      this.list.tabIndex = -1;
    }
    if (opts.anchorInput) {
      this.anchorInput = opts.anchorInput;
      this.anchorInput.setAttribute('aria-controls', this.list.id);
      this.anchorInput.setAttribute('aria-autocomplete', 'list');
      this.anchorInput.addEventListener('blur', this.onAnchorBlur);
    }
    this.el.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !e.isComposing) {
        // A caret has no place in the tab order of controls inside the editor.
        if (this.origin?.isContentEditable) {
          e.preventDefault();
          e.stopPropagation();
        }
        this.close('tab');
      } else if (this.key(e)) {
        e.preventDefault();
        e.stopPropagation();
      }
    });
    this.el.addEventListener('focusout', (e) => {
      if (e.relatedTarget && !this.el.contains(e.relatedTarget as Node)) this.close('outside');
    });
    this.onClose = opts.onClose;
    this.status.setAttribute('role', 'status');
    this.el.append(this.list, this.status);
    (opts.parent ?? document.body).append(this.el);
  }
  private anchorInput?: HTMLElement;
  private onAnchorBlur = () => this.close('outside');
  onClose?: (reason: CloseReason) => void;
  stopOutside?: () => void;

  private get activeOwner() { return this.anchorInput ?? this.input ?? this.list; }


  setItems(items: PopItem[], empty = 'No results') {
    const selectedId = this.items[this.sel]?.id;
    this.items = items;
    const selected = selectedId === undefined ? -1 : items.findIndex((item) => item.id === selectedId);
    this.sel = selected >= 0 ? selected : Math.max(0, items.findIndex((i) => i.current));
    this.rows = [];
    this.list.replaceChildren();
    this.activeOwner.removeAttribute('aria-activedescendant');
    this.status.textContent = items.length ? '' : empty;
    if (!items.length) { this.reposition(); return; }
    let section: string | undefined;
    let chips: HTMLElement | undefined;
    items.forEach((it, i) => {
      if (!it.chip) chips = undefined;
      if (it.section && it.section !== section) {
        section = it.section;
        chips = undefined;
        const h = el('div', 'md-sec', section);
        h.setAttribute('role', 'presentation');
        this.list.append(h);
      }
      const row = el('div', `md-row${it.desc ? ' tall' : ''}${it.chip ? ' md-chip' : ''}${it.chip && it.current ? ' on' : ''}`);
      if (it.tip) { row.title = it.tip; row.setAttribute('aria-label', it.tip); }
      row.id = `${this.list.id}-${i}`;
      row.setAttribute('role', this.role === 'menu' ? (it.checked === undefined ? 'menuitem' : it.radio ? 'menuitemradio' : 'menuitemcheckbox') : 'option');
      if (this.role === 'menu' && it.checked !== undefined) row.setAttribute('aria-checked', String(it.checked));
      if (it.icon !== undefined) {
        const tile = el('span', `md-ic${it.tone ? ` md-ic-${it.tone}` : ''}`);
        if (typeof it.icon === 'string') tile.textContent = it.icon;
        else tile.append(it.icon);
        tile.setAttribute('aria-hidden', 'true');
        row.append(tile);
      }
      const text = el('span', 'md-text');
      const title = el(it.struck ? 's' : 'span', 'md-title', it.title);
      if (it.current && !it.chip) {
        const tick = el('span', 'md-current-mark', ' ✓');
        tick.setAttribute('aria-hidden', 'true');
        title.append(tick);
        if (this.role === 'menu' && it.checked === undefined) row.setAttribute('aria-current', 'true');
      }
      text.append(title);
      if (it.desc) text.append(el('span', 'md-desc', it.desc));
      row.append(text);
      if (it.hint) row.append(el('span', 'md-hint', it.hint));
      row.addEventListener('mousemove', () => { if (this.sel !== i) this.select(i, false); });
      row.addEventListener('mousedown', (e) => { if (e.button === 0) e.preventDefault(); });
      row.addEventListener('click', () => this.pick(i));
      if (it.chip) {
        if (!chips) { chips = el('div', 'md-chips'); chips.setAttribute('role', 'presentation'); this.list.append(chips); }
        chips.append(row);
      } else this.list.append(row);
      this.rows.push(row);
    });
    this.select(this.sel, true);
    this.reposition();
  }

  select(i: number, scroll = true) {
    this.rows[this.sel]?.classList.remove('sel');
    if (this.role === 'listbox') this.rows[this.sel]?.setAttribute('aria-selected', 'false');
    this.sel = i;
    const r = this.rows[i];
    if (!r) return;
    r.classList.add('sel');
    if (this.role === 'listbox') r.setAttribute('aria-selected', 'true');
    this.activeOwner.setAttribute('aria-activedescendant', r.id);
    if (!scroll) return;
    // scroll only the list (scrollIntoView would also scroll the page)
    const l = this.list; // position: relative, so offsetTop is relative to the list
    const head = r.previousElementSibling?.classList.contains('md-sec') ? (r.previousElementSibling as HTMLElement) : r;
    if (head.offsetTop < l.scrollTop) l.scrollTop = head.offsetTop - 4;
    else if (r.offsetTop + r.offsetHeight > l.scrollTop + l.clientHeight) l.scrollTop = r.offsetTop + r.offsetHeight - l.clientHeight + 4;
  }

  pick(i = this.sel) {
    const it = this.items[i];
    if (it) it.run();
  }

  /** Handles a navigation key; true when consumed. */
  key(e: KeyboardEvent): boolean {
    if (e.isComposing) return false; // IME: Enter confirms the composition, not a pick
    const n = this.items.length;
    if (e.key === 'Escape') { this.close('escape'); return true; }
    if (!n) return false;
    if (e.key === 'ArrowDown') { this.select((this.sel + 1) % n); return true; }
    if (e.key === 'ArrowUp') { this.select((this.sel - 1 + n) % n); return true; }
    if (this.role === 'menu' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key === 'Home' || e.key === 'End')) {
      this.select(e.key === 'Home' ? 0 : n - 1);
      return true;
    }
    if (e.key === 'Enter' || (this.role === 'menu' && e.key === ' ')) { this.pick(); return true; }
    return false;
  }

  /** Place below `anchor` (viewport rect), flipping above when there is no room, clamped to the viewport. */
  place(anchor: DOMRect) {
    this.anchor = anchor;
    this.reposition();
  }
  private reposition() {
    const a = this.anchor;
    if (!a) return;
    const gap = 4, m = 8;
    const { offsetWidth: w, offsetHeight: h } = this.el;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    let top = a.bottom + gap;
    if (top + h > vh - m && a.top - gap - h >= m) top = a.top - gap - h;
    top = Math.max(m, Math.min(top, vh - h - m));
    const left = Math.max(m, Math.min(a.left, vw - w - m));
    this.el.style.left = `${left + window.scrollX}px`;
    this.el.style.top = `${top + window.scrollY}px`;
  }

  focus(origin = document.activeElement) {
    if (origin instanceof HTMLElement) this.origin = origin;
    this.activeOwner.focus({ preventScroll: true });
  }

  closed = false;
  close(reason: CloseReason = 'dismiss') {
    if (this.closed) return;
    this.closed = true;
    this.stopOutside?.();
    this.anchorInput?.removeEventListener('blur', this.onAnchorBlur);
    if (this.anchorInput?.getAttribute('aria-controls') === this.list.id) {
      for (const name of ['aria-controls', 'aria-autocomplete', 'aria-activedescendant']) this.anchorInput.removeAttribute(name);
    }
    if (reason === 'escape' || reason === 'tab') this.origin?.focus({ preventScroll: true });
    this.el.remove();
    this.onClose?.(reason);
  }
}

/** Close a popup when the pointer goes down anywhere outside it (and outside `keep`). */
export function closeOnOutside(p: Popup, ...keep: (Element | null | undefined)[]) {
  const down = (e: MouseEvent) => {
    const t = e.target as Node;
    if (p.el.contains(t) || keep.some((k) => k?.contains(t))) return;
    p.close('outside');
  };
  document.addEventListener('mousedown', down, true);
  p.stopOutside = () => document.removeEventListener('mousedown', down, true);
}

// ── filtering (pure) ──────────────────────────────────────────────────────
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Match score of `query` against a title and aliases; -1 = no match. Prefix > word prefix > alias > fuzzy. */
export function score(query: string, title: string, aliases = ''): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = title.toLowerCase();
  if (t.startsWith(q)) return 4;
  const qw = words(q);
  const tw = words(title);
  const aw = words(aliases);
  // every query word is a prefix of some title word ("head 2" → "Heading 2")
  if (qw.length && qw.every((w) => tw.some((x) => x.startsWith(w)))) return 3;
  if (qw.length && qw.every((w) => tw.some((x) => x.startsWith(w)) || aw.some((x) => x.startsWith(w)))) return 2;
  // fuzzy (3+ chars): query chars in order, starting at a word start of the title
  const flat = q.replace(/\s+/g, '');
  if (flat.length >= 3 && tw.some((x) => x[0] === flat[0])) {
    let i = 0;
    for (const ch of t) if (ch === flat[i]) i++;
    if (i === flat.length) return 1;
  }
  return -1;
}

/** Filter items, best match first; sections stay together, ordered by their best item. */
export function filterItems<T extends { title: string; keys?: string; section?: string }>(items: T[], query: string): T[] {
  if (!query.trim()) return items;
  const hits = items.map((it, i) => ({ it, i, s: score(query, it.title, it.keys) })).filter((h) => h.s >= 0);
  const best = new Map<string | undefined, number>();
  for (const h of hits) best.set(h.it.section, Math.max(best.get(h.it.section) ?? -1, h.s));
  const firstIdx = new Map<string | undefined, number>();
  hits.forEach((h) => { if (!firstIdx.has(h.it.section)) firstIdx.set(h.it.section, h.i); });
  return hits
    .sort((a, b) => (best.get(b.it.section)! - best.get(a.it.section)!) || (firstIdx.get(a.it.section)! - firstIdx.get(b.it.section)!) || (b.s - a.s) || (a.i - b.i))
    .map((h) => h.it);
}
