// Drag and drop of toolbar symbols onto the diagram canvas: a step (add after it), a link (insert between its ends) or empty
// canvas (a free step). Only drags that carry SHAPE_MIME are accepted, so files and text dragged in are left alone.
// Drag-over only highlights; the single edit happens on drop.
import { nodeAt } from './view';
import { edgeAt } from './edges';

/** DataTransfer type a toolbar symbol carries; the value is the shape key. */
export const SHAPE_MIME = 'application/x-md-diagram-shape';

export type DropTarget = { kind: 'node'; id: string } | { kind: 'edge'; key: string } | { kind: 'canvas' };

/** What a drop at `target` would do: a known step wins over a link under it; anything else is the canvas. */
export function dropTargetAt(target: EventTarget | null, knownNode: (id: string) => boolean, knownEdge: (key: string) => boolean): DropTarget {
  const id = nodeAt(target, knownNode);
  if (id) return { kind: 'node', id };
  const key = edgeAt(target);
  if (key && knownEdge(key)) return { kind: 'edge', key };
  return { kind: 'canvas' };
}

export const sameTarget = (a: DropTarget | null, b: DropTarget | null): boolean =>
  a === b || (!!a && !!b && a.kind === b.kind && (a.kind === 'canvas' || (a.kind === 'node' ? a.id === (b as typeof a).id : a.key === (b as { key: string }).key)));

export interface DropActions {
  resolve(target: EventTarget | null): DropTarget | null;
  highlight(t: DropTarget | null): void;
  drop(t: DropTarget, shape: string, event: DragEvent): void;
}

const carriesShape = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes(SHAPE_MIME);

/** Wire drag-over highlight and drop on the canvas element. */
export function wireDrop(canvas: HTMLElement, a: DropActions, signal?: AbortSignal) {
  let current: DropTarget | null = null;
  const show = (t: DropTarget | null) => {
    if (sameTarget(t, current)) return;
    current = t;
    a.highlight(t);
  };
  const over = (e: DragEvent) => {
    if (!carriesShape(e)) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer!.dropEffect = 'copy';
    show(a.resolve(e.target));
  };
  canvas.addEventListener('dragenter', over, { signal });
  canvas.addEventListener('dragover', over, { signal });
  canvas.addEventListener('dragleave', (e) => {
    if (!(e.relatedTarget instanceof Node) || !canvas.contains(e.relatedTarget)) show(null);
  }, { signal });
  canvas.addEventListener('drop', (e) => {
    if (!carriesShape(e)) return;
    e.preventDefault();
    e.stopPropagation();
    const shape = e.dataTransfer!.getData(SHAPE_MIME);
    const t = a.resolve(e.target);
    show(null);
    if (shape && t) a.drop(t, shape, e);
  }, { signal });
}
