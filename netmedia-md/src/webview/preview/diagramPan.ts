// Grab-to-pan lives on the diagram viewport and never calls document scrolling or model edits.
export function installDiagramPan(viewport: HTMLElement, signal: AbortSignal) {
  let held: AbortController | null = null;
  let drag: { id: number; x: number; y: number; left: number; top: number } | null = null;
  let suppressClick = false;
  const capture = { capture: true, signal };

  function endDrag() {
    const id = drag?.id;
    drag = null;
    viewport.classList.remove('md-diagram-panning');
    if (id !== undefined && viewport.hasPointerCapture(id)) viewport.releasePointerCapture(id);
  }

  function release() {
    held?.abort();
    held = null;
    endDrag();
    viewport.classList.remove('md-diagram-grab');
  }

  viewport.addEventListener('keydown', event => {
    if (event.key === 'Escape' && held) {
      release();
    } else {
      if (event.code !== 'Space' || event.target !== viewport || event.isComposing
        || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      if (!held) {
        held = new AbortController();
        viewport.classList.add('md-diagram-grab');
        const options = { signal: held.signal, capture: true };
        window.addEventListener('blur', release, options);
        window.addEventListener('keyup', e => {
          if (e.code === 'Space') release();
        }, options);
      }
    }
    event.preventDefault();
    event.stopImmediatePropagation();
  }, capture);

  viewport.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !event.isPrimary) return;
    suppressClick = false;
    if (!held || (event.target instanceof Element && event.target.closest('input, textarea, select, button'))) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    suppressClick = true;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
      left: viewport.scrollLeft, top: viewport.scrollTop };
    viewport.setPointerCapture(event.pointerId);
    viewport.classList.add('md-diagram-panning');
    viewport.dispatchEvent(new Event('md-diagram-pan'));
  }, capture);

  viewport.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    viewport.scrollTo({
      left: drag.left + drag.x - event.clientX,
      top: drag.top + drag.y - event.clientY,
      behavior: 'instant',
    });
  }, capture);

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const) {
    viewport.addEventListener(type, event => {
      if (event.pointerId !== drag?.id) return;
      event.stopImmediatePropagation();
      endDrag();
    }, capture);
  }

  for (const type of ['click', 'dblclick'] as const) {
    viewport.addEventListener(type, event => {
      if (!suppressClick || event.detail === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
    }, capture);
  }

  viewport.addEventListener('blur', release, { signal });
  signal.addEventListener('abort', release, { once: true });
}
