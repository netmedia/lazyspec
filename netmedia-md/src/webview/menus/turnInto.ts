// "Turn into" popup items for the current block, shared by the bubble's dropdown and the block handle's menu.
import type { Editor } from '@tiptap/core';
import { TURN_INTO, currentKind, turnInto } from '../blocks/blocks';
import { shortcutLabel } from '../shortcuts';
import { KIND_ICON } from './icons';
import type { PopItem } from './popup';

/** "Turn into" items for the current selection; `after` runs once a kind was applied. */
export function turnIntoItems(editor: Editor, after: () => void = () => {}): PopItem[] {
  const cur = currentKind(editor);
  return TURN_INTO.map((t) => ({
    title: t.title, icon: KIND_ICON[t.kind](), hint: t.shortcut ? shortcutLabel(t.shortcut) : '', current: t.kind === cur,
    run: () => { turnInto(editor, t.kind); after(); },
  }));
}
