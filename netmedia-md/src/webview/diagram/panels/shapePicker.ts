// Shape choosers of the visual diagram editor: the shared symbol button (static catalog icon + name), the "More shapes" list
// (search field + all 53 shapes grouped by family, business names, arrow keys / Home / End, Enter picks), the quick list of a
// handle's mini menu (QUICK_KEYS, then "More shapes…") and the centred "Add first step" panel of an empty diagram.
// Icons are static SVG from shapes/catalog.ts (code, not document content), parsed with DOMParser, never innerHTML.
import { SHAPE_MIME } from '../canvas/drop';
import { QUICK_KEYS, SHAPES, icon, resolveShape, shortName } from '../shapes/catalog';
import type { ShapeDef } from '../shapes/catalog';
import { FAMILIES } from '../shapes/families';
import type { FamilyKey } from '../shapes/families';

/** Parse a static catalog icon into an element. */
const icons = new Map<string, Element>(); // parsed once per shape, cloned for every button (the gallery shows 53+)
export function iconElement(key: string): Element {
  let tpl = icons.get(key);
  if (!tpl) {
    const doc = new DOMParser().parseFromString(icon(key), 'image/svg+xml');
    tpl = document.importNode(doc.documentElement, true);
    icons.set(key, tpl);
  }
  return tpl.cloneNode(true) as Element;
}

/** A mouse click on a draggable symbol: say how it is used instead of dropping it. */
export function nudge(b: HTMLElement, tip = 'Drag onto the canvas') {
  b.dataset.tip = tip;
  b.classList.remove('md-dg-nudge');
  void b.offsetWidth; // restart the hint
  b.classList.add('md-dg-nudge');
  setTimeout(() => b.classList.remove('md-dg-nudge'), 1600);
}

/** A button showing a symbol: icon and name; `withName` false gives an icon button. */
export function shapeButton(key: string, cls: string, withName = true, name = shortName(key)): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.dataset.shape = key;
  b.append(iconElement(key));
  if (withName) b.append(Object.assign(document.createElement('span'), { className: 'md-dg-pick-name', textContent: name }));
  return b;
}

/** Shapes whose name, key, alias, use or family matches every word of `q` (all of them for an empty query). */
export function filterShapes(q: string): ShapeDef[] {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...SHAPES];
  return SHAPES.filter((s) => {
    const hay = [s.name, s.key, ...s.aliases, s.use, FAMILIES[s.family].name].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Arrow / Home / End move focus between the visible items of `list`; ArrowUp on the first goes to `before`. */
function listKeys(list: HTMLElement, before?: HTMLElement) {
  list.addEventListener('keydown', (e) => {
    const items = [...list.querySelectorAll<HTMLButtonElement>('button:not([hidden])')];
    const i = items.indexOf(document.activeElement as HTMLButtonElement);
    let next: HTMLElement | undefined;
    if (e.key === 'ArrowDown') next = items[Math.min(items.length - 1, i + 1)];
    else if (e.key === 'ArrowUp') next = i <= 0 ? before ?? items[0] : items[i - 1];
    else if (e.key === 'Home') next = items[0];
    else if (e.key === 'End') next = items[items.length - 1];
    else return;
    e.preventDefault();
    next?.focus({ preventScroll: false });
  });
}

/** "More shapes": search plus the grouped list of all shapes. Focus the returned `search` after opening. */
export function allShapes(onPick: (key: string) => void): { dom: HTMLElement; search: HTMLInputElement } {
  const dom = document.createElement('div');
  dom.className = 'md-dg-picker';
  const search = document.createElement('input');
  search.type = 'search';
  search.className = 'md-dg-input md-dg-search';
  search.placeholder = 'Search shapes';
  search.setAttribute('aria-label', 'Search shapes');
  const list = document.createElement('div');
  list.className = 'md-dg-picker-list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Shapes');
  const groups: { head: HTMLElement; items: HTMLButtonElement[] }[] = [];
  for (const fam of Object.keys(FAMILIES) as FamilyKey[]) {
    const head = Object.assign(document.createElement('div'), { className: 'md-dg-picker-head', textContent: FAMILIES[fam].name });
    const items = SHAPES.filter((s) => s.family === fam).map((s) => {
      const b = shapeButton(s.key, 'md-dg-pick', true, s.name);
      b.setAttribute('role', 'option');
      b.title = s.use;
      b.append(Object.assign(document.createElement('span'), { className: 'md-dg-pick-use', textContent: s.use }));
      b.draggable = true;
      b.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(SHAPE_MIME, s.key);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      });
      b.addEventListener('click', (e) => (e.detail === 0 ? onPick(s.key) : nudge(b)));
      return b;
    });
    groups.push({ head, items });
    list.append(head, ...items);
  }
  const filter = () => {
    const keep = new Set(filterShapes(search.value).map((s) => s.key));
    for (const g of groups) {
      for (const b of g.items) b.hidden = !keep.has(b.dataset.shape!);
      g.head.hidden = g.items.every((b) => b.hidden);
    }
  };
  search.addEventListener('input', filter);
  search.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const first = list.querySelector<HTMLButtonElement>('button:not([hidden])');
    if (e.key === 'ArrowDown' && first) { e.preventDefault(); first.focus(); }
    else if (e.key === 'Enter' && first) { e.preventDefault(); first.click(); }
  });
  listKeys(list, search);
  dom.append(search, list);
  return { dom, search };
}

/** The mini menu of a quick-add handle: QUICK_KEYS, then "More shapes…". */
export function quickShapes(onPick: (key: string) => void, onMore: () => void): HTMLElement {
  const list = document.createElement('div');
  list.className = 'md-dg-quick';
  for (const key of QUICK_KEYS) {
    const b = shapeButton(key, 'md-dg-pick');
    b.setAttribute('role', 'menuitem');
    b.title = resolveShape(key)?.use ?? '';
    b.addEventListener('click', () => onPick(key));
    list.append(b);
  }
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'md-dg-pick md-dg-more';
  more.setAttribute('role', 'menuitem');
  more.textContent = 'More shapes…';
  more.addEventListener('click', onMore);
  list.append(more);
  listKeys(list);
  return list;
}

/** The centred panel of a diagram with no steps: "Add first step" with Start / End, Process and Decision. */
export function firstStepPanel(onPick: (key: string) => void): HTMLElement {
  const box = document.createElement('div');
  box.className = 'md-dg-first';
  box.append(Object.assign(document.createElement('p'), { textContent: 'Add first step' }));
  const row = document.createElement('div');
  row.className = 'md-dg-first-row';
  for (const key of ['stadium', 'rect', 'diam']) {
    const b = shapeButton(key, 'md-dg-btn md-dg-first-btn');
    b.addEventListener('click', () => onPick(key));
    row.append(b);
  }
  box.append(row);
  return box;
}
