// Coalesce external document revisions into temporary page and overview marks and one actionable toast.
import type { Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { SourceMap } from '../markdown/markdown';
import { rememberReadingJump } from '../reading/anchors';
import { toast } from '../toast';
import { diffBlocks, type Spot } from './diff';
import { pulseOverview } from './overview';

const FADE_MS = 2500; // 1 s full, then a 1.5 s fade (external.css)
const STATIC_MS = 2500;
const TOAST_WINDOW_MS = 3000;
const TOAST_MS = 4000;

type Anchor = { spot: Spot; target: Element; top: number; height: number; left: number; width: number };

export function mountExternalFlash(editor: Editor) {
  let doc: PMNode | undefined;
  let spots: Spot[] = [];
  let blockCount = 0;
  let cleanup: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shownAt = -Infinity;
  let message: HTMLSpanElement | undefined;
  let button: HTMLButtonElement | undefined;

  const clearMarks = () => {
    clearTimeout(timer);
    cleanup?.();
    cleanup = undefined;
  };

  function anchors(changes: Spot[]): Anchor[] {
    const view = editor.view.dom;
    const blocks = Array.from(view.children).filter(el => !el.classList.contains('ProseMirror-widget'));
    const props = document.querySelector<HTMLElement>('.md-props:not([hidden])');
    return changes.flatMap(spot => {
      const end = spot.kind === 'deleted' && spot.index >= blockCount && blockCount > 0;
      const target = spot.kind === 'properties' ? props : blocks[end ? blockCount - 1 : spot.index];
      if (!target) return [];
      const rect = target.getBoundingClientRect();
      return [{
        spot, target, left: rect.left, width: rect.width,
        top: end ? rect.bottom - 2 : rect.top,
        height: spot.kind === 'deleted' ? 2 : rect.height,
      }];
    });
  }

  function display(points: Anchor[]) {
    clearMarks();
    if (!points.length) return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const scrollY = window.scrollY, scrollX = window.scrollX;
    const layer = document.createElement('div');
    layer.className = 'md-external-layer md-external-fade';
    layer.setAttribute('aria-hidden', 'true');
    const marks: HTMLElement[] = [];
    const bands = points.map(({ spot, top, height, left, width }) => {
      const mark = document.createElement('div');
      mark.className = spot.kind === 'deleted' ? 'md-external-deleted' : 'md-external-block';
      const band = { top: top + scrollY, height };
      Object.assign(mark.style, { top: `${band.top}px`, height: `${height}px`, left: `${left + scrollX}px`, width: `${width}px` });
      layer.append(mark);
      marks.push(mark);
      return band;
    });
    document.body.append(layer);
    const disposeOverview = pulseOverview(editor.view.dom, bands);
    // The change ruler or a scrollbar can appear during the flash and move the page without resizing it.
    let frame = 0;
    const origin = points.map(({ target }) => target.getBoundingClientRect().top + scrollY);
    const follow = () => {
      const rects = points.map(({ target }) => target.isConnected ? target.getBoundingClientRect() : undefined);
      rects.forEach((rect, i) => {
        if (rect) Object.assign(marks[i].style, {
          top: `${bands[i].top + rect.top + window.scrollY - origin[i]}px`, left: `${rect.left + window.scrollX}px`, width: `${rect.width}px`,
        });
      });
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    cleanup = () => { cancelAnimationFrame(frame); layer.remove(); disposeOverview(); };
    timer = setTimeout(clearMarks, reduced ? STATIC_MS : FADE_MS);
  }

  function announce(first: Anchor | undefined) {
    const now = performance.now();
    const text = `Updated from disk · ${spots.length} ${spots.length === 1 ? 'section' : 'sections'}`;
    if (now - shownAt >= TOAST_WINDOW_MS) {
      toast(text, TOAST_MS);
      shownAt = now;
      const node = document.querySelector('.md-toast.on');
      message = document.createElement('span');
      message.className = 'md-external-message';
      message.textContent = text;
      node?.replaceChildren(message);
      button = undefined;
    }
    if (!message?.parentElement?.classList.contains('on')) return;
    if (message.textContent !== text) message.textContent = text;
    const accessibleTop = document.querySelector('.md-top-row')?.getBoundingClientRect().bottom ?? 0;
    if (!first || (first.top + first.height > accessibleTop && first.top < window.innerHeight)) {
      button?.remove();
      button = undefined;
      return;
    }
    if (button) return;
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'md-external-show';
    button.textContent = 'Show';
    button.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
    });
    button.addEventListener('click', () => {
      if (doc !== editor.state.doc || !spots.length) return;
      const change = spots[0];
      const target = anchors([change])[0]?.target;
      if (!target) return;
      rememberReadingJump(editor.view);
      target.scrollIntoView({ block: 'center', behavior: 'instant' });
      display(anchors([change]));
      // Keep a keyboard user's focus on a visible element when the transient toast goes away.
      if (document.activeElement === button) editor.view.dom.focus({ preventScroll: true });
      button?.remove();
      button = undefined;
    });
    message.parentElement.append(button);
  }

  editor.on('destroy', () => { clearMarks(); button?.remove(); });
  return (before: { doc: PMNode; frontmatter: string }, after: { source: SourceMap; frontmatter: string }) => {
    const diff = diffBlocks(before.doc, after.source.doc);
    if (before.frontmatter !== after.frontmatter) {
      diff.spots.push(after.frontmatter ? { kind: 'properties', index: -1 } : { kind: 'deleted', index: 0 });
    }
    const previous = cleanup && doc === before.doc ? spots.map(diff.remap) : [];
    doc = after.source.doc;
    blockCount = diff.count;
    const merged = new Map<string, Spot>();
    for (const spot of [...previous, ...diff.spots]) if (spot) merged.set(`${spot.kind}:${spot.index}`, spot);
    spots = [...merged.values()].sort((a, b) => a.index - b.index || Number(b.kind === 'deleted') - Number(a.kind === 'deleted'));
    if (!spots.length) return;
    const points = anchors(spots);
    display(points);
    if (diff.spots.length) announce(points[0]);
  };
}
