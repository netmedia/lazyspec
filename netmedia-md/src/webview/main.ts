// Webview bootstrap: styles, the page skeleton, and the editor assembled from the shared schema plus the editor-only
// parts (menus, blocks, images, previews); sync.ts connects it to the host. The TextDocument stays the source of truth.
import { Editor } from '@tiptap/core';
import { mountChanges } from './changes/controller';
import { TrackChanges } from './changes/plugin';
import { mountCompare } from './compare/view';
import { images, listLinkTargets, listPages } from './bridge';
import { setDirectivePages } from './markdown/nodes/directive';
import { BlockHandle } from './blocks/handle';
import { BlockKeys } from './blocks/keys';
import { DocumentFind } from './blocks/find';
import { mountBlockLayout } from './blocks/blockLayout';
import { ParagraphFocus } from './blocks/paragraphFocus';
import { fontFaces } from './fonts';
import { ImageView } from './images/view';
import { extensions } from './markdown/schema';
import { bubbleExtensions } from './menus/bubble';
import { dateExtension } from './menus/date';
import { emojiExtension } from './menus/emoji';
import { AutoToc } from './outline/toc';
import { OutlineExtension } from './outline/outline';
import { HeadingLink } from './outline/headingLink';
import { BrokenLinks } from './links/broken';
import { LinkCard } from './links/card';
import { FootnoteHover } from './preview/footnoteHover';
import { mountBacklinks } from './backlinks/backlinks';
import { slashExtension } from './menus/slash';
import { MermaidView, preloadMermaid } from './preview/mermaid';
import { mountPreviewScrollState } from './preview/previewDock';
import { insertDiagram, STARTER } from './diagram/index';
import { mountMinimap } from './minimap/minimap';
import { mountPathBar } from './pathBar';
import { propsStrip } from './props/index';
import { ReadingGuard } from './reading/readingGuard';
import { mountReader } from './reading/reader';
import { mountViewSettings } from './settings';
import { mountWishlist } from './wishlist';
import { css } from './styles';
import { tableExtensions } from './tables';
import { EditMarkMenu } from './menus/editMarkMenu';
import { startDiagramTab } from './diagramTab';
import { handleDrop, handlePaste, isApplyingMarkdown, onEditorUpdate, sendImage, setFrontmatter, startSync } from './sync';

const style = document.createElement('style');
style.textContent = fontFaces + '\n' + css;
document.head.append(style);

const host = document.getElementById('editor')!;
setDirectivePages(listPages);
if (host.dataset.mode === 'compare') mountCompare(host);
else mountEditor(host);

function mountEditor(host: HTMLElement) {
  let refreshChanges: (() => void) | undefined;
  const props = propsStrip(text => { setFrontmatter(text); refreshChanges?.(); });
  const page = document.createElement('div');
  page.className = 'md-page';
  host.append(props.el, page);
  const topRow = host.dataset.mode === 'edit' ? document.createElement('div') : undefined;
  if (topRow) {
    topRow.className = 'md-top-row';
    host.prepend(topRow);
    mountPathBar(topRow);
  }
  mountBacklinks(host);

  const editor = new Editor({
    element: page,
    // editor-only extensions (need a view) stay out of the shared schema list used by the headless toMarkdown
    extensions: [...extensions({ placeholder: true }), ...bubbleExtensions(), EditMarkMenu, slashExtension({ saveImage: sendImage, listPages, listImages: images.listImages, listLinkTargets }), BlockHandle, BlockKeys, ...(host.dataset.mode !== 'diagram' && host.dataset.mode !== 'drive' ? [DocumentFind] : []), ...(host.dataset.mode === 'edit' ? [TrackChanges, ParagraphFocus, ReadingGuard.configure({ applyingMarkdown: isApplyingMarkdown }), AutoToc] : []), ...tableExtensions(), emojiExtension(), dateExtension(), OutlineExtension, HeadingLink, LinkCard, BrokenLinks, FootnoteHover, MermaidView, ImageView.configure({ bridge: images })],
    content: '',
    editorProps: {
      attributes: { role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Document', spellcheck: 'true' },
      handlePaste,
      handleDrop,
    },
    onUpdate: onEditorUpdate,
  });

  if (host.dataset.mode === 'edit') mountBlockLayout(editor, page);
  const reader = host.dataset.mode === 'edit' ? mountReader(editor, props.commitFocused) : undefined;
  if (reader && topRow) mountViewSettings(topRow, reader);
  if (host.dataset.mode === 'edit') refreshChanges = mountChanges(editor);
  startSync(editor, page, props.show, props.commitFocused, reader, reader ? mountWishlist(host) : undefined);
  if (host.dataset.mode === 'edit') mountMinimap(editor);
  if (host.dataset.mode !== 'diagram') mountPreviewScrollState();
  if (host.dataset.mode === 'diagram') { preloadMermaid(); startDiagramTab(editor); }
  if (host.dataset.mode === 'drive') {
    window.addEventListener('md-drive-mermaid', () => insertDiagram(editor, editor.state.selection.from, STARTER));
    window.addEventListener('md-drive-code', (event) => {
      const language = (event as CustomEvent<unknown>).detail;
      const attrs = { language: typeof language === 'string' && /^[a-z0-9-]{1,24}$/.test(language) ? language : null };
      editor.commands.insertContent({ type: 'codeBlock', attrs });
      editor.view.focus();
    });
  }
}
