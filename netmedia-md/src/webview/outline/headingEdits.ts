// Identify a local text edit whose only effect on later block positions is a constant shift.
import type { Node } from '@tiptap/pm/model';

export interface TextblockEdit { from: number; delta: number; blockPos: number; type: string; before: Node; after: Node }

export function localTextblockEdit(before: Node, after: Node): TextblockEdit | undefined {
  const from = before.content.findDiffStart(after.content);
  if (from === null) return;
  const end = before.content.findDiffEnd(after.content);
  if (!end) return;
  const oldStart = before.resolve(from), newStart = after.resolve(from);
  if (!oldStart.parent.isTextblock || !oldStart.parent.sameMarkup(newStart.parent) ||
    !oldStart.sameParent(before.resolve(end.a)) || !newStart.sameParent(after.resolve(end.b))) return;
  return { from, delta: after.content.size - before.content.size, blockPos: oldStart.before(), type: oldStart.parent.type.name,
    before: oldStart.parent, after: newStart.parent };
}

export function plainTextblockEdit(before: Node, after: Node): TextblockEdit | undefined {
  const edit = localTextblockEdit(before, after);
  return edit?.type === 'heading' ? undefined : edit;
}
