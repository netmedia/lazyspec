// Canvas keyboard for the visual diagram editor: arrows walk the graph, Enter renames, A adds a Process, ⇧Enter a
// Decision after, C connects, Delete removes the step or link, Escape cancels / deselects / leaves, ⌘Z / ⇧⌘Z undo and redo
// through the document history.
// Per the sync.ts rule every handled key is preventDefault + stopPropagation (else VS Code's workbench sees it too);
// ⌘S and other unhandled chords pass through untouched so saving keeps working.
import type { Graph } from '../model/types';

export interface CanvasActions {
  graph(): Graph;
  selected(): string | null;
  hasSelection?(): boolean;
  fitSelection?(): boolean;
  /** Selected link key, or null. */
  selectedEdge(): string | null;
  connecting(): boolean;
  select(id: string | null): void;
  rename(id: string): void;
  renameLink?(key: string): void;
  /** Add a step of `shape` (default Process) after `id`. */
  addNext(id: string | null, shape?: string): void;
  startConnect(id: string): void;
  cancelConnect(): void;
  remove(id: string): void;
  removeSelection?(): void;
  removeLink(key: string): void;
  undo(): void;
  redo(): void;
  close(): void;
}

type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight';

/** The step an arrow key moves to: ↓ first next step, ↑ first previous step, ←/→ sibling branches (same previous step);
 *  falls back to source order so every step is reachable. Nothing selected: the first step. */
export function neighbour(g: Graph, from: string | null, key: Arrow): string | null {
  const ids = g.nodes.map((n) => n.id);
  if (!ids.length) return null;
  if (!from || !ids.includes(from)) return ids[0];
  const i = ids.indexOf(from);
  const byOrder = (d: 1 | -1) => ids[(i + d + ids.length) % ids.length];
  if (key === 'ArrowDown') return g.edges.find((e) => e.from === from && e.to !== from && ids.includes(e.to))?.to ?? byOrder(1);
  if (key === 'ArrowUp') return g.edges.find((e) => e.to === from && e.from !== from && ids.includes(e.from))?.from ?? byOrder(-1);
  const parent = g.edges.find((e) => e.to === from && e.from !== from)?.from;
  const sibs = parent ? [...new Set(g.edges.filter((e) => e.from === parent && ids.includes(e.to)).map((e) => e.to))] : [];
  if (sibs.length > 1) {
    const j = sibs.indexOf(from);
    return sibs[(j + (key === 'ArrowRight' ? 1 : -1) + sibs.length) % sibs.length];
  }
  return byOrder(key === 'ArrowRight' ? 1 : -1);
}

const isField = (t: EventTarget | null) => t instanceof HTMLElement && (t.matches('input, textarea, select') || t.isContentEditable);

/** ⌘Z / ⇧⌘Z (and ⌘Y) anywhere in the editor except text fields, which keep their own undo. */
export function historyKey(e: KeyboardEvent, a: Pick<CanvasActions, 'undo' | 'redo'>): boolean {
  if (!(e.metaKey || e.ctrlKey) || e.altKey || isField(e.target)) return false;
  const redo = (e.code === 'KeyZ' && e.shiftKey) || (e.code === 'KeyY' && !e.shiftKey);
  if (!redo && !(e.code === 'KeyZ' && !e.shiftKey)) return false;
  e.preventDefault();
  e.stopPropagation();
  if (redo) a.redo(); else a.undo();
  return true;
}

/** Handle Escape once transient UI has had a chance to cancel. */
export function escapeKey(e: KeyboardEvent, a: CanvasActions): boolean {
  if (e.key !== 'Escape' || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return false;
  e.preventDefault();
  e.stopPropagation();
  if (a.connecting()) a.cancelConnect();
  else if (a.selected() || a.selectedEdge() || a.hasSelection?.()) a.select(null);
  else a.close();
  return true;
}

/** Keydown on the canvas; returns true when handled (and stopped). */
export function canvasKey(e: KeyboardEvent, a: CanvasActions): boolean {
  if (e.isComposing) return false;
  if (historyKey(e, a) || escapeKey(e, a)) return true;
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  const sel = a.selected();
  const link = sel ? null : a.selectedEdge();
  let handled = true;
  if (e.shiftKey && e.code === 'Digit2') handled = a.fitSelection?.() ?? false;
  else switch (e.key) {
    case 'ArrowUp': case 'ArrowDown': case 'ArrowLeft': case 'ArrowRight': {
      const next = neighbour(a.graph(), sel, e.key);
      if (next) a.select(next); else handled = false;
      break;
    }
    case 'Enter':
      if (sel && e.shiftKey) a.addNext(sel, 'diam');
      else if (sel) a.rename(sel);
      else if (link && a.renameLink && !e.shiftKey) a.renameLink(link);
      else handled = false;
      break;
    case 'F2':
      if (sel) a.rename(sel);
      else if (link && a.renameLink) a.renameLink(link);
      else handled = false;
      break;
    case 'a': if (!e.shiftKey) a.addNext(sel); else handled = false; break;
    case 'c': case 'C': if (sel && !e.shiftKey) a.startConnect(sel); else handled = false; break;
    case 'Delete': case 'Backspace':
      if (sel) a.remove(sel);
      else if (link) a.removeLink(link);
      else if (a.hasSelection?.() && a.removeSelection) a.removeSelection();
      else handled = false;
      break;
    default: handled = false;
  }
  if (handled) { e.preventDefault(); e.stopPropagation(); }
  return handled;
}
