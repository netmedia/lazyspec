// Shared change model for the diff core and review UI, and the optional keyboard navigator.
import type { JSONContent } from '@tiptap/core';

export type ChangeKind = 'added' | 'removed' | 'changed' | 'moved';

export interface Change {
  id: number;
  kind: ChangeKind;
  detail?: 'text' | 'heading' | 'table' | 'code' | 'list' | 'link' | 'image' | 'property' | 'block';
  /** Current ProseMirror positions; for removed blocks both are the display anchor. */
  from: number;
  to: number;
  inserted: { from: number; to: number }[];
  removed: { at: number; text: string }[];
  removedMarkdown?: string;
  removedNodes?: JSONContent[];
  blockCount?: number;
  previousValue?: string;
  currentValue?: string;
  /** Current-doc position where a moved item used to be. */
  movedFrom?: number;
  /** 1-based current source lines (base lines for removed content). */
  lines: { from: number; to: number };
  baseLines?: { from: number; to: number };
  note?: string;
}

export interface ChangeSet {
  changes: Change[];
  counts: Record<ChangeKind, number>;
}

let navigator: ((dir: 1 | -1) => boolean) | undefined;

export function setChangesNavigator(fn: (dir: 1 | -1) => boolean) {
  navigator = fn;
}

export function navigateChanges(dir: 1 | -1): boolean {
  return navigator?.(dir) ?? false;
}
