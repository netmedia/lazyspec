// Standalone link box for pages without the editor (dist/linkPrompt.js, an ES module): openLinkPrompt() mounts the
// same popover as the editor's link box inside its own `.md-link-prompt` root and injects its styles once, scoped
// to that root, so nothing leaks into the host page. Colours default to linkPrompt.css; `dark` picks the dark set.
import { openLinkPrompt as openCore } from './menus/linkPrompt';
import type { LinkPromptHandle, LinkPromptOptions } from './menus/linkPrompt';
import { embeddedStyles } from './embeddedStyles';
import tokens from './styles/tokens.css';
import menus from './styles/menus.css';
import defaults from './styles/linkPrompt.css';

export type { LinkPromptHandle, LinkPromptOptions, PromptTarget } from './menus/linkPrompt';
export interface StandaloneLinkPromptOptions extends LinkPromptOptions {
  /** Dark colours; default follows prefers-color-scheme. */
  dark?: boolean;
}

const ROOT = 'md-link-prompt';
const STYLE_ID = 'md-link-prompt-styles';

function injectStyles(doc: Document) {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = embeddedStyles(`${tokens}\n${menus}`, `.${ROOT}`) + '\n' + defaults;
  doc.head.append(style);
}

export function openLinkPrompt(options: StandaloneLinkPromptOptions): LinkPromptHandle {
  injectStyles(document);
  const dark = options.dark ?? (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches);
  const root = document.createElement('div');
  root.className = `${ROOT} md-theme-colors ${dark ? 'vscode-dark' : 'vscode-light'}`;
  (options.parent ?? document.body).append(root);
  const { done, onRemove } = options;
  return openCore({
    ...options,
    parent: root,
    done: (href, target) => { root.remove(); done(href, target); },
    onRemove: onRemove && (() => { root.remove(); onRemove(); }),
  });
}
