// Super Edit layout: the block's diagram editor fills its whole webview (a fixed layer over the page). Used by diagram tabs
// (host/diagramTab.ts: one block per editor tab, so VS Code can maximize, split or move it); same editor, same
// one-transaction edits, same undo. Pure class toggles on the block and <body>; the layout lives in styles/diagram.css.

export const SUPER = 'md-super-edit';
const blockOf = (el: Element) => el.closest<HTMLElement>('.md-preview-block');

/** Edit diagram opens the block in its own tab (`mdEditor.diagramEditor: "tab"`, body class from settings.ts). */
export const superByDefault = () => document.body.classList.contains('md-diagram-fullscreen');
export const isSuper = (el: Element) => !!blockOf(el)?.classList.contains(SUPER);
/** This webview is a diagram tab (host/diagramTab.ts): one block, always Super Edit. */
export const inDiagramTab = () => document.body.classList.contains('md-diagram-tab');

export function setSuper(el: Element, on: boolean) {
  const block = blockOf(el);
  if (!block || block.classList.contains(SUPER) === on) return;
  const scroll = document.scrollingElement;
  if (on) block.dataset.mdReturnScroll = String(scroll?.scrollTop ?? 0);
  block.classList.toggle(SUPER, on);
  document.body.classList.toggle('md-super-editing', !!document.querySelector(`.${SUPER}`));
  if (!on && scroll && block.dataset.mdReturnScroll) scroll.scrollTop = Number(block.dataset.mdReturnScroll);
  window.dispatchEvent(new Event('resize')); // the canvas re-measures its overlays
}

/** Leaving visual mode always leaves Super Edit too. */
export const leaveSuper = (block: Element) => setSuper(block, false);
