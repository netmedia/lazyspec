// The existing shape picker and directional placement share the selected step's add popover.
import { quickPlacement } from '../canvas/quickPlacement';
import type { CanvasView } from '../canvas/view';
import type { Point } from '../model/layout';
import { openPopover } from './popover';
import { quickShapes } from './shapePicker';

export function openQuickAdd(host: HTMLElement, canvas: CanvasView, anchor: HTMLElement, id: string,
  add: (shape: string, at?: Point) => void, more: (anchor: HTMLElement) => void) {
  const list = quickShapes(shape => { pop.close(); add(shape); }, () => { pop.close(); more(anchor); });
  list.setAttribute('role', 'menu');
  list.setAttribute('aria-label', 'Quick shapes');
  const placement = quickPlacement(canvas, id, point => { pop.close(); add('rect', point); });
  const content = document.createElement('div');
  content.append(list);
  if (placement) content.append(placement.row);
  const pop = openPopover(host, anchor, content, { label: 'Add a step', role: 'dialog', onClose: placement?.clear });
  list.querySelector('button')?.focus({ preventScroll: true });
}
