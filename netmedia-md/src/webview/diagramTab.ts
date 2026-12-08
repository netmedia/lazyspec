// A diagram-only webview enters its editor as soon as the source block arrives.
import type { Editor } from '@tiptap/core';
import { Selection } from '@tiptap/pm/state';
import { post } from './bridge';
import { OPEN_EVENT } from './diagram/index';

export function startDiagramTab(editor: Editor) {
  document.body.classList.add('md-diagram-tab');
  const root = editor.view.dom;
  const open = () => {
    const block = root.querySelector('.md-mermaid-block');
    if (!block) return;
    document.getElementById('md-diagram-boot')?.remove();
    if (block.classList.contains('md-preview-visual-mode') || !block.querySelector('.md-preview-edit:not([hidden])')) return;
    const { state } = editor.view;
    editor.view.dispatch(state.tr.setSelection(Selection.atEnd(state.doc)).setMeta('addToHistory', false));
    block.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: {} }));
  };
  const observer = new MutationObserver(open);
  observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
  root.addEventListener('md-diagram-done', () => {
    observer.disconnect();
    window.dispatchEvent(new Event('md-flush'));
    post({ type: 'closeDiagramTab' });
  }, { once: true });
  editor.on('destroy', () => observer.disconnect());
  open();
}
