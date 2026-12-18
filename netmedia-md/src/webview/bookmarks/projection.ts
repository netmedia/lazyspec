// Schedule bookmark projection in bounded idle slices and hold its resolved snapshot.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import type { BookmarkAnchor } from '../../protocol';
import { relocateAnnotation, sameAnchor, type BlockIndex } from './anchors';

type Located = { saved: BookmarkAnchor; at: BookmarkAnchor };
export type Projection = { doc: PMNode; revision: number; index: BlockIndex; locations: Map<string, Located>; missing: Map<string, BookmarkAnchor> };

export function* projectRegular(saved: BookmarkAnchor, index: BlockIndex, previous: Projection | undefined,
    revision: number, edits: readonly Transaction[]): Generator<void, BookmarkAnchor> {
  const old = previous?.locations.get(saved.id);
  const known = old && (sameAnchor(old.saved, saved) || sameAnchor(old.at, saved));
  const lost = previous?.missing.get(saved.id);
  const stillLost = lost && (previous?.revision === revision || sameAnchor(lost, { ...saved, detached: true }));
  const selector = known ? old.at : stillLost ? lost : saved;
  if (previous?.doc === index.doc && (known || stillLost)) return selector;
  const at = yield* relocateAnnotation(selector, index, known ? previous?.index : undefined, known ? edits : []);
  return at ?? { ...selector, detached: true };
}

/** Work in small batches, including when Chromium's idle timeout fires during continuous input. */
export function projectWhenIdle(run: (more: () => boolean) => void): () => void {
  const request = window.requestIdleCallback?.bind(window);
  if (!request) {
    const timer = setTimeout(() => {
      const end = performance.now() + 3;
      run(() => performance.now() < end);
    });
    return () => clearTimeout(timer);
  }
  const callback = request(deadline => {
    const end = performance.now() + 3;
    run(() => performance.now() < end && (deadline.didTimeout || deadline.timeRemaining() > 1));
  }, { timeout: 1000 });
  return () => window.cancelIdleCallback(callback);
}
