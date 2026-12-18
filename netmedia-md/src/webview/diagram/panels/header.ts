// Header of the visual diagram editor: Shapes (TOOLBAR symbols and
// "More shapes": drag them onto the canvas, a link or a step; a mouse click only says so, Enter adds after the selection),
// Lines (connector styles: drag onto a connector, or click / Enter to restyle the selected one: `md-dg-line` event), Layout
// (direction, Lanes, Compact, Auto layout) and View (zoom; the smart layer adds Trace and Tools), then help, Source and
// Done. Never edits text by itself: every change goes through `HeaderActions` (one edit per action).
import { shortcutLabel } from '../../shortcuts';
import type { Direction, Graph, OpResult } from '../model/types';
import { TOOLBAR, resolveShape } from '../shapes/catalog';
import { SHAPE_MIME } from '../canvas/drop';
import { LINE_MIME } from '../canvas/lineDrop';
import { openIn, openPopover } from './popover';
import type { Popover } from './popover';
import { allShapes, nudge, shapeButton } from './shapePicker';
import { buildLanes } from './lanes';
import { ToolbarOverflow } from './toolbarOverflow';
import { openArrange, type ArrangeActions } from './arrange';

export interface HeaderActions {
  zoomControls?: HTMLElement;
  copyImage?: HTMLButtonElement;
  arrange: ArrangeActions;
  /** A symbol picked from the toolbar or "More shapes". */
  pick(shape: string): void;
  setDir(dir: Direction): void;
  edit(op: (g: Graph) => Graph | OpResult): void;
  resetLayout(): void;
  compact(): void;
  properties(): void;
  source(): void;
  done(): void;
}

const helpKeys = (): [string, string][] => [
  ['↑ ↓ ← →', 'Move between steps'], ['Enter or F2', 'Rename selected step or connector'], ['A', 'Add a process'], [shortcutLabel('Shift+Enter'), 'Add a decision after'],
  [shortcutLabel('Shift+2'), 'Fit selection'], ['Space + drag', 'Pan the diagram'], ['C', 'Connect to another step'], ['Delete', 'Remove step or link'], ['Esc', 'Deselect, then leave'], [shortcutLabel('Mod+Z'), 'Undo'], [shortcutLabel('save'), 'Save the file'],
];

function button(text: string, label: string, onClick: (b: HTMLButtonElement) => void, cls = 'md-dg-btn'): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = text;
  b.title = label;
  b.setAttribute('aria-label', label);
  b.addEventListener('click', () => onClick(b));
  return b;
}

/** Connector styles offered in the Lines panel (Mermaid operators): the five common ones, so the bar stays one row. */
const LINES: [string, string, string][] = [
  ['-->', 'Arrow', 'M2 6 H27 M22 2 L27 6 L22 10'], ['-.->', 'Dotted arrow', 'M2 6 H25 M22 2 L27 6 L22 10'],
  ['==>', 'Thick arrow', 'M2 6 H25 M21 2 L26 6 L21 10'], ['---', 'Line', 'M2 6 H28'],
  ['<-->', 'Two arrows', 'M3 6 H27 M7 2 L3 6 L7 10 M23 2 L27 6 L23 10'],
  // circle and cross ends stay in the link inspector's Line type
];

function lineIcon(op: string, d: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 30 12');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  if (op.includes('.')) path.setAttribute('stroke-dasharray', '2 3');
  if (op.includes('=')) path.setAttribute('stroke-width', '2.6');
  svg.append(path);
  return svg;
}

/** A named group of controls in the top bar. */
export function group(name: string, cls: string, ...items: HTMLElement[]): HTMLElement {
  const g = document.createElement('div');
  g.className = `md-dg-group ${cls}`;
  g.setAttribute('role', 'group');
  g.setAttribute('aria-label', name);
  g.append(...items);
  return g;
}

function helpContent(): HTMLElement {
  const box = document.createElement('div');
  box.className = 'md-dg-help';
  const keys = document.createElement('div');
  keys.className = 'md-dg-keys';
  for (const [k, what] of helpKeys()) {
    keys.append(Object.assign(document.createElement('kbd'), { textContent: k }), Object.assign(document.createElement('span'), { textContent: what }));
  }
  const tip = Object.assign(document.createElement('p'), {
    className: 'md-dg-empty',
    textContent: 'Drag a symbol from Shapes onto empty space (it stays where you drop it), onto a link (inserted there) or onto a step (added after it); with the keyboard, Enter adds it after the selection. Drag a style from Lines onto a connector. Select a step and use its + handle for the next step. Drag from empty space to select several steps, then use Arrange or drag any selected step. Drag a group by its title. Hold Alt while dragging to bypass snapping.',
  });
  box.append(keys, tip);
  return box;
}

export class Header {
  readonly dom = document.createElement('div');
  private tools: HTMLButtonElement[] = [];
  private dirButtons: HTMLButtonElement[] = [];
  private lanesBtn: HTMLButtonElement;
  private compactBtn: HTMLButtonElement;
  private resetBtn: HTMLButtonElement;
  private propertiesBtn: HTMLButtonElement;
  private overflow: ToolbarOverflow;
  private arrangeBtn: HTMLButtonElement;
  private count = 0;
  private movable = false;
  private graph: Graph | null = null;

  constructor(private host: HTMLElement, private a: HeaderActions) {
    this.dom.className = 'md-dg-bar';

    const bar = document.createElement('div');
    bar.className = 'md-dg-tools';
    bar.setAttribute('role', 'toolbar');
    bar.setAttribute('aria-label', 'Add a symbol');
    for (const [key, name] of TOOLBAR) {
      const b = shapeButton(key, 'md-dg-tool', false);
      const use = resolveShape(key)?.use ?? '';
      b.title = `${name}: ${use}. Drag onto the canvas, a link or a step (Enter adds it after the selection).`;
      b.setAttribute('aria-label', `Add ${name}`);
      b.draggable = true;
      // a mouse click never drops a step; a keyboard press (detail 0) adds it after the selection
      b.addEventListener('click', (e) => (e.detail === 0 ? a.pick(key) : nudge(b)));
      b.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(SHAPE_MIME, key);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      });
      this.tools.push(b);
      bar.append(b);
    }
    const more = button('More', 'More shapes', (b) => this.openMore(b), 'md-dg-btn md-dg-morebtn');
    more.setAttribute('aria-haspopup', 'dialog');
    this.tools.push(more);
    bar.append(more);

    const seg = document.createElement('div');
    seg.className = 'md-dg-seg';
    seg.setAttribute('role', 'group');
    seg.setAttribute('aria-label', 'Direction');
    for (const [dir, text, label] of [['TD', '↓', 'Top to bottom'], ['LR', '→', 'Left to right']] as const) {
      const b = button(text, label, () => a.setDir(dir));
      b.dataset.dir = dir;
      this.dirButtons.push(b);
      seg.append(b);
    }
    this.lanesBtn = button('Groups', 'Groups', (b) => this.openLanes(b));
    this.lanesBtn.setAttribute('aria-haspopup', 'dialog');
    const help = button('?', 'Keyboard and tips', (b) => {
      const pop = openPopover(host, b, helpContent(), { label: 'Keyboard and tips' });
      pop.el.tabIndex = -1;
      pop.el.focus({ preventScroll: true });
    }, 'md-dg-btn md-dg-help-btn');
    help.setAttribute('aria-haspopup', 'dialog');
    this.compactBtn = button('Compact', 'Compact diagram spacing', () => a.compact());
    this.compactBtn.hidden = this.compactBtn.disabled = true;
    this.resetBtn = button('Tidy', 'Restore automatic layout and routes', () => a.resetLayout()); // ⇧⌘L
    this.resetBtn.hidden = this.resetBtn.disabled = true;
    const lines = document.createElement('div');
    lines.className = 'md-dg-lines';
    for (const [op, name, d] of LINES) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'md-dg-line';
      b.dataset.line = op;
      b.title = `${name} (${op}): drag onto a connector (Enter restyles the selected one).`;
      b.setAttribute('aria-label', `${name} line`);
      b.draggable = true;
      b.append(lineIcon(op, d));
      b.addEventListener('dragstart', (e) => {
        e.dataTransfer?.setData(LINE_MIME, op);
        if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
      });
      // applies to the selected connector (the smart layer decides; with none selected it says how to use it)
      b.addEventListener('click', () => this.dom.dispatchEvent(new CustomEvent('md-dg-line', { detail: { op, button: b }, bubbles: true })));
      this.tools.push(b);
      lines.append(b);
    }
    const moreControls = button('⋯', 'More diagram controls', () => this.overflow.open(), 'md-dg-btn md-dg-overflow-trigger');
    const done = button('Done', 'Done editing the diagram', () => a.done(), 'md-dg-btn md-dg-primary');
    this.propertiesBtn = button('Properties', 'Selection properties', () => a.properties(), 'md-dg-btn md-dg-properties');
    this.setProperties(false, false);
    this.arrangeBtn = button('Arrange', 'Arrange selection', b => openArrange(host, b, this.count, this.movable, a.arrange));
    this.arrangeBtn.setAttribute('aria-haspopup', 'dialog');
    this.arrangeBtn.hidden = true;
    this.dom.append(
      group('Shapes', 'md-dg-group-shapes', bar),
      group('Lines', 'md-dg-group-lines', lines),
      group('Layout', 'md-dg-group-layout', seg, this.lanesBtn, this.compactBtn, this.resetBtn, this.arrangeBtn),
      group('View', 'md-dg-group-view', ...[a.zoomControls, a.copyImage].filter((control) => !!control), this.propertiesBtn),
      group('Editor actions', 'md-dg-actions', help,
        button('Source', 'Edit the diagram source', () => a.source())),
      moreControls, done);
    this.overflow = new ToolbarOverflow(host, this.dom, moreControls, done);
  }

  destroy() { this.overflow.destroy(); }

  setSelection(count: number, movable: boolean) {
    this.count = count;
    this.movable = movable;
    this.arrangeBtn.hidden = count === 0;
  }

  setProperties(available: boolean, open: boolean) {
    this.propertiesBtn.hidden = !available;
    this.propertiesBtn.setAttribute('aria-pressed', String(open));
  }

  /** Keep the toolbar reachable while its diagram intersects the pane. */
  pin(floating = true): { top: number; bottom: number } {
    this.overflow.fit();
    if (!floating) return this.dom.getBoundingClientRect();
    const pane = this.host.getBoundingClientRect();
    const height = this.dom.offsetHeight;
    const restingTop = pane.top - height - 5;
    const top = pane.bottom > 0 && pane.top < window.innerHeight
      ? Math.max(restingTop, Math.min(8, pane.bottom - height))
      : restingTop;
    const offset = top - restingTop;
    this.dom.style.translate = offset ? `0 ${offset}px` : '';
    this.host.style.setProperty('--dg-toolbar-offset', `${offset}px`);
    return { top, bottom: top + height };
  }

  setCompactEnabled(enabled: boolean) {
    this.compactBtn.hidden = this.compactBtn.disabled = !enabled;
  }

  /** Reflect the graph (direction, enabled state); refresh an open Lanes menu. */
  setGraph(g: Graph | null, manual = false) {
    this.resetBtn.hidden = this.resetBtn.disabled = !g || !manual;
    this.graph = g;
    const dir = g?.dir === 'TB' ? 'TD' : g?.dir;
    for (const b of this.dirButtons) {
      b.setAttribute('aria-pressed', String(b.dataset.dir === dir));
      b.disabled = !g;
    }
    for (const b of [...this.tools, this.lanesBtn]) b.disabled = !g;
    const pop = openIn(this.host);
    if (pop?.el.querySelector('.md-dg-lanes') && g) {
      const focused = [...pop.el.querySelectorAll<HTMLElement>('input, select')].findIndex((control) => control === document.activeElement);
      pop.el.replaceChildren(buildLanes(g, this.a.edit));
      if (focused >= 0) pop.el.querySelectorAll<HTMLElement>('input, select')[focused]?.focus({ preventScroll: true });
    }
  }

  /** Open "More shapes" under `anchor` (the More button by default); picking adds via `pick`. */
  openMore(anchor: HTMLElement = this.tools[this.tools.length - 1], pick: (key: string) => void = this.a.pick) {
    let pop: Popover | null = null;
    const { dom, search } = allShapes((key) => { pop?.close(); pop = null; pick(key); });
    pop = openPopover(this.host, anchor, dom, { label: 'More shapes' });
    search.focus({ preventScroll: true });
  }

  private openLanes(anchor: HTMLElement) {
    if (!this.graph) return;
    const pop = openPopover(this.host, anchor, buildLanes(this.graph, this.a.edit), { label: 'Groups' });
    pop.el.querySelector<HTMLInputElement>('.md-dg-newlane')?.focus({ preventScroll: true });
  }
}
