// Schedule bookmark projection in bounded idle slices and hold its resolved snapshot.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { BookmarkAnchor } from '../../protocol';
import type { BlockIndex } from './anchors';

type Located = { saved: BookmarkAnchor; at: BookmarkAnchor };
export type Projection = { doc: PMNode; revision: number; index: BlockIndex; locations: Map<string, Located>; missing: Map<string, BookmarkAnchor> };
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
