// Reapply a pending annotation edit to the latest sidecar without overwriting concurrent edits.
import { isDeepStrictEqual } from 'node:util';
import type { BookmarkAnchor } from '../protocol';

export function mergeAnnotation(base: BookmarkAnchor, edit: BookmarkAnchor, disk: BookmarkAnchor): BookmarkAnchor | undefined {
  const result = { ...disk };
  for (const field of Object.keys({ ...base, ...edit }) as (keyof BookmarkAnchor)[]) {
    if (isDeepStrictEqual(base[field], edit[field])) continue;
    if (!isDeepStrictEqual(base[field], disk[field]) && !isDeepStrictEqual(edit[field], disk[field])) return;
    Object.assign(result, { [field]: edit[field] });
  }
  return result;
}
