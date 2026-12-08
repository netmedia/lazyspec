// Quick-add handles of the visual diagram editor: small "+" buttons on the canvas overlay at the outgoing side of the selected
// step (below for TD/TB, right for LR, above for BT, left for RL). A decision gets two, "Yes" and "No", stacked on the side
// across the flow (right for TD, below for LR), away from where its branches and their labels leave. "+" adds a Process (one edit); its caret, or a right-click, opens the mini shape menu. `handleSpots`
// is the pure placement; `renderHandles` draws buttons only (labels via textContent). Never edits text by itself.
import type { Direction } from '../model/types';

export type Side = 'down' | 'right' | 'up' | 'left';
export interface Box { left: number; top: number; width: number; height: number }
export interface Spot {
  /** Centre of the handle, stage px. */
  x: number;
  y: number;
  side: Side;
  /** Link label the new step gets ('' for a plain step, 'Yes' / 'No' on a decision). */
  label: string;
}

/** Distance from the step's box to the handle's near edge, px. */
export const HANDLE_GAP = 10;
/** Half the spacing between the two stacked handles of a decision, px (28px handles + 6px apart). */
export const PAIR_HALF = 17;

const FLOW: Record<Direction, Side> = { TD: 'down', TB: 'down', LR: 'right', BT: 'up', RL: 'left' };
const ACROSS: Record<Side, Side> = { down: 'right', up: 'right', right: 'down', left: 'down' };

/** Anchor point on `side` of the box; the handle's near edge sits there (CSS per side translates it outward). */
function at(box: Box, side: Side, shift = 0): { x: number; y: number } {
  const cx = box.left + box.width / 2;
  const cy = box.top + box.height / 2;
  switch (side) {
    case 'down': return { x: cx + shift, y: box.top + box.height + HANDLE_GAP };
    case 'up': return { x: cx + shift, y: box.top - HANDLE_GAP };
    case 'right': return { x: box.left + box.width + HANDLE_GAP, y: cy + shift };
    case 'left': return { x: box.left - HANDLE_GAP, y: cy + shift };
  }
}

/** Where the handles of a selected step go. A decision's branches leave along the flow and carry labels there, so its
 *  Yes / No handles stack just outside the box on the side across the flow, clear of the outgoing links and their labels. */
export function handleSpots(dir: Direction, box: Box, decision: boolean, connected = false): Spot[] {
  const flow = FLOW[dir] ?? 'down';
  if (!decision) {
    const side = connected ? ACROSS[flow] : flow;
    return [{ ...at(box, side), side, label: '' }];
  }
  const across = ACROSS[flow];
  const step = across === 'down' || across === 'up' ? PAIR_HALF * 2.2 : PAIR_HALF;
  return [{ ...at(box, across, -step), side: across, label: 'Yes' }, { ...at(box, across, step), side: across, label: 'No' }];
}

export interface HandleActions {
  /** "+" clicked: add a Process with this link label. */
  add(label: string): void;
  /** Caret / right-click: open the mini shape menu for this link label, anchored at `anchor`. */
  menu(label: string, anchor: HTMLElement): void;
}

const stopKeys = (b: HTMLElement) => b.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') e.stopPropagation();
});

/** Replace the layer's handles (none when `spots` is empty). */
export function renderHandles(layer: HTMLElement, spots: readonly Spot[], stepName: string, a: HandleActions) {
  layer.replaceChildren();
  for (const s of spots) {
    const wrap = document.createElement('div');
    wrap.className = `md-dg-handle md-dg-handle-${s.side}`;
    wrap.style.left = `${s.x}px`;
    wrap.style.top = `${s.y}px`;
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'md-dg-plus';
    plus.dataset.label = s.label;
    const what = s.label ? `the ${s.label} branch of ${stepName}` : `after ${stepName}`;
    plus.setAttribute('aria-label', `Add a step ${what}`);
    plus.title = `Add a step ${what} (right-click for other symbols)`;
    plus.textContent = s.label;
    plus.addEventListener('click', () => a.add(s.label));
    plus.addEventListener('contextmenu', (e) => { e.preventDefault(); a.menu(s.label, plus); });
    const caret = document.createElement('button');
    caret.type = 'button';
    caret.className = 'md-dg-caret';
    caret.setAttribute('aria-label', `Choose the symbol to add ${what}`);
    caret.setAttribute('aria-haspopup', 'dialog');
    caret.title = 'Choose a symbol';
    caret.addEventListener('click', () => a.menu(s.label, caret));
    stopKeys(plus);
    stopKeys(caret);
    wrap.append(plus, caret);
    layer.append(wrap);
  }
}
