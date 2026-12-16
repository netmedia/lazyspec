// Allow only the host's document projection to change the editor while Reading Mode is active.
import { Extension } from '@tiptap/core';
import { Plugin } from '@tiptap/pm/state';

export const ReadingGuard = Extension.create<{ applyingMarkdown: () => boolean }>({
  name: 'mdReadingGuard',
  addOptions: () => ({ applyingMarkdown: () => false }),
  addProseMirrorPlugins() {
    const editor = this.editor;
    return [new Plugin({
      filterTransaction: (tr) => !tr.docChanged || editor.options.editable || this.options.applyingMarkdown(),
      props: {
        // ProseMirror handles mousedown even when read-only and can prevent native text selection.
        handleDOMEvents: { mousedown: view => !view.editable },
      },
    })];
  },
});
