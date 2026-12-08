// Left column of the full-size diagram editor (a diagram tab): a gallery of every Mermaid 12 shape, one foldable category per
// symbol family (colour dot, count), tiles with the icon above the name, and search. Tiles are dragged onto the canvas, a
// link or a step; a mouse click only says so; Enter adds the shape after the selection.
// Show / hide: pinned open, or folded to a rail of category icons that opens with hover intent (a short delay, so passing
// the pointer over it does not flicker), stays open while it has focus or a search, closes a moment after the pointer
// leaves, and during a drag stays put but turns see-through and click-through, so the canvas under it takes the drop
// (folding it would hide the dragged tile, and Chromium cancels a drag whose source loses its box). "/" on the canvas opens it and focuses the search.
// Search: matches name, alias, use and family; the matched words are marked; a count and an empty state; ↓ enters the
// tiles, arrows move through the grid, Enter adds, Escape clears the search, then returns to the canvas.
// Keys typed here stay here (sync.ts rule), ⌘S passes. The pinned choice is per viewer in localStorage (absent = pinned).
import { SHAPE_MIME } from '../canvas/drop';
import { SHAPES } from '../shapes/catalog';
import { FAMILIES, type FamilyKey } from '../shapes/families';
import { filterShapes, nudge, shapeButton } from './shapePicker';

const PIN_KEY = 'md.diagram.shapesPinned';
const OPEN_DELAY = 140, CLOSE_DELAY = 320;
/** Category dot colours follow the meaning colours of the drawing (decision blue, waiting amber, data purple, terminals ink). */
const DOT: Partial<Record<FamilyKey, string>> = { decision: '#218bff', control: '#bf8700', io: '#a475f9', storage: '#a475f9', event: 'var(--dg-fg)' };

const readPinned = () => { try { return localStorage.getItem(PIN_KEY) !== 'false'; } catch { return true; } };
const writePinned = (on: boolean) => { try { localStorage.setItem(PIN_KEY, String(on)); } catch { /* storage unavailable */ } };
const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** `text` with every query word marked, built from text nodes (no innerHTML). */
function marked(text: string, words: string[]): Node[] {
  const f = fold(text);
  const hits = new Array<boolean>(text.length).fill(false);
  for (const w of words) for (let i = f.indexOf(w); w && i >= 0; i = f.indexOf(w, i + 1)) hits.fill(true, i, i + w.length);
  const out: Node[] = [];
  for (let i = 0; i < text.length;) {
    let j = i;
    while (j < text.length && hits[j] === hits[i]) j++;
    out.push(hits[i] ? Object.assign(document.createElement('mark'), { textContent: text.slice(i, j) }) : document.createTextNode(text.slice(i, j)));
    i = j;
  }
  return out;
}

export interface ShapeSidebar { dom: HTMLElement; openSearch(): void }

export function shapeSidebar(onPick: (key: string) => void, back: () => void, signal: AbortSignal): ShapeSidebar {
  const side = document.createElement('aside');
  side.className = 'md-dg-side';
  side.setAttribute('aria-label', 'Shapes');

  // ── open / fold ──
  let timer = 0;
  const rail = () => side.classList.contains('md-dg-side-rail');
  const peek = (on: boolean) => { clearTimeout(timer); side.classList.toggle('md-dg-side-peek', on && rail()); };
  const later = (on: boolean, ms: number) => { clearTimeout(timer); timer = window.setTimeout(() => peek(on), ms); };
  const busy = () => side.contains(document.activeElement) || !!search.value;
  side.addEventListener('pointerenter', () => { if (rail()) later(true, OPEN_DELAY); });
  let dragging = false;
  side.addEventListener('pointerleave', () => { if (rail() && !busy() && !dragging) later(false, CLOSE_DELAY); });
  side.addEventListener('focusin', () => peek(true));
  side.addEventListener('focusout', (e) => { if (!side.contains(e.relatedTarget as Node | null) && !search.value) later(false, CLOSE_DELAY); });

  const head = document.createElement('div');
  head.className = 'md-dg-side-head';
  const title = Object.assign(document.createElement('span'), { className: 'md-dg-side-title', textContent: 'Shapes' });
  const pin = document.createElement('button');
  pin.type = 'button';
  pin.className = 'md-dg-side-pin';
  const narrow = window.matchMedia?.('(max-width: 760px)');
  let pinned = readPinned();
  const setPinned = (on: boolean) => {
    side.classList.toggle('md-dg-side-rail', !on);
    if (on) side.classList.remove('md-dg-side-peek');
    pin.setAttribute('aria-pressed', String(on));
    pin.textContent = on ? '«' : '»';
    pin.title = narrow?.matches ? 'Open shapes' : on ? 'Fold the shapes to a rail (opens when you point at it)' : 'Keep the shapes open';
    pin.setAttribute('aria-label', pin.title);
  };
  const fit = () => {
    peek(false);
    setPinned(pinned && !narrow?.matches);
  };
  pin.addEventListener('click', () => {
    if (narrow?.matches) { peek(true); search.focus(); return; }
    const on = rail();
    pinned = on;
    writePinned(on);
    setPinned(on);
    if (!on) { pin.blur(); peek(false); }
  });
  head.append(title, pin);

  // ── search ──
  const box = document.createElement('div');
  box.className = 'md-dg-side-searchbox';
  const search = Object.assign(document.createElement('input'), { type: 'search', className: 'md-dg-input md-dg-side-search', placeholder: 'Search shapes  /', autocomplete: 'off', spellcheck: false });
  search.setAttribute('aria-label', 'Search shapes');
  const count = Object.assign(document.createElement('output'), { className: 'md-dg-side-count' });
  count.setAttribute('aria-live', 'polite');
  box.append(search, count);
  const hint = Object.assign(document.createElement('p'), { className: 'md-dg-side-hint', textContent: 'Drag onto the canvas, a link or a step.' });
  const empty = Object.assign(document.createElement('p'), { className: 'md-dg-side-empty', hidden: true });
  const body = document.createElement('div');
  body.className = 'md-dg-side-body';
  const railIcons = document.createElement('div');
  railIcons.className = 'md-dg-side-railicons';
  railIcons.setAttribute('aria-hidden', 'true');

  const tiles: HTMLButtonElement[] = [];
  const names = new Map<HTMLButtonElement, { el: Element; text: string }>();
  const cats: { el: HTMLDetailsElement; items: HTMLButtonElement[]; open: boolean }[] = [];
  for (const fam of Object.keys(FAMILIES) as FamilyKey[]) {
    const shapes = SHAPES.filter((s) => s.family === fam);
    if (!shapes.length) continue;
    const cat = document.createElement('details');
    cat.className = 'md-dg-cat';
    cat.open = true;
    const sum = document.createElement('summary');
    const dot = Object.assign(document.createElement('span'), { className: 'md-dg-cat-dot' });
    dot.style.background = DOT[fam] ?? 'var(--dg-muted)';
    sum.append(dot, Object.assign(document.createElement('span'), { className: 'md-dg-cat-name', textContent: FAMILIES[fam].name }),
      Object.assign(document.createElement('span'), { className: 'md-dg-cat-count', textContent: String(shapes.length) }));
    const grid = document.createElement('div');
    grid.className = 'md-dg-tiles';
    const items = shapes.map((s) => {
      const b = shapeButton(s.key, 'md-dg-tile', true, s.name);
      b.title = `${s.name}: ${s.use}`;
      b.setAttribute('aria-label', `${s.name}: drag onto the canvas, Enter adds it`);
      b.draggable = true;
      b.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(SHAPE_MIME, s.key);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
        dragging = true;
        clearTimeout(timer);
        // next frame: the drag has its image by then; the panel only fades and lets the drop through (never folds mid-drag)
        requestAnimationFrame(() => { if (dragging) side.classList.add('md-dg-side-dragging'); });
      });
      b.addEventListener('dragend', () => { dragging = false; side.classList.remove('md-dg-side-dragging'); if (rail()) peek(false); });
      b.addEventListener('click', (e) => (e.detail === 0 ? onPick(s.key) : nudge(b)));
      names.set(b, { el: b.querySelector('.md-dg-pick-name')!, text: s.name });
      return b;
    });
    tiles.push(...items);
    grid.append(...items);
    cat.append(sum, grid);
    cats.push({ el: cat, items, open: true });
    cat.addEventListener('toggle', () => { if (!search.value) cats.find((c) => c.el === cat)!.open = cat.open; });
    body.append(cat);
    const icon = shapeButton(shapes[0].key, 'md-dg-rail-icon', false);
    icon.tabIndex = -1;
    icon.title = FAMILIES[fam].name;
    icon.addEventListener('click', () => { peek(true); cat.open = true; cat.scrollIntoView({ block: 'start' }); });
    railIcons.append(icon);
  }

  const visible = () => tiles.filter((b) => !b.hidden);
  const apply = () => {
    const q = search.value.trim();
    const words = fold(q).split(/\s+/).filter(Boolean);
    const keep = new Set(filterShapes(q).map((s) => s.key));
    for (const c of cats) {
      for (const b of c.items) b.hidden = !keep.has(b.dataset.shape!);
      c.el.hidden = c.items.every((b) => b.hidden);
      c.el.open = q ? true : c.open;
    }
    for (const [, n] of names) n.el.replaceChildren(...(words.length ? marked(n.text, words) : [document.createTextNode(n.text)]));
    count.textContent = q ? `${keep.size} of ${SHAPES.length}` : '';
    empty.hidden = keep.size > 0;
    empty.textContent = keep.size ? '' : `No shape matches “${q}”. Try decision, data, document, wait or person.`;
    hint.hidden = !!q;
  };
  search.addEventListener('input', apply);

  // ── keys: grid navigation, Enter adds, Escape clears then leaves ──
  side.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') return;
    e.stopPropagation();
    const list = visible();
    const at = list.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => { const t = list[Math.max(0, Math.min(list.length - 1, i))]; t?.focus(); t?.scrollIntoView({ block: 'nearest' }); };
    if (e.key === 'Escape') {
      e.preventDefault();
      if (search.value) { search.value = ''; apply(); search.focus(); } else { (document.activeElement as HTMLElement | null)?.blur(); peek(false); back(); }
    } else if (e.target === search && e.key === 'Enter') { e.preventDefault(); list[0]?.click(); }
    else if (e.target === search && e.key === 'ArrowDown') { e.preventDefault(); go(0); }
    else if (at >= 0 && e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); }
    else if (at >= 0 && e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
    else if (at >= 0 && e.key === 'ArrowDown') { e.preventDefault(); go(at + 2); }
    else if (at >= 0 && e.key === 'ArrowUp') { e.preventDefault(); if (at < 2) search.focus(); else go(at - 2); }
    else if (at >= 0 && e.key === 'Home') { e.preventDefault(); go(0); }
    else if (at >= 0 && e.key === 'End') { e.preventDefault(); go(list.length - 1); }
  });

  side.append(head, railIcons, box, hint, empty, body);
  fit();
  narrow?.addEventListener('change', fit, { signal });
  apply();
  return {
    dom: side,
    openSearch: () => { peek(true); search.focus(); search.select(); },
  };
}
