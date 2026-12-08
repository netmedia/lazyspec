// The webview stylesheet, assembled from the per-concern files in cascade order (esbuild loads .css as text).
import find from './find.css';
import tokens from './tokens.css';
import documentCss from './document.css';
import lists from './lists.css';
import callouts from './callouts.css';
import code from './code.css';
import tables from './tables.css';
import blocks from './blocks.css';
import menus from './menus.css';
import preview from './preview.css';
import images from './images.css';
import props from './props.css';
import outline from './outline.css';
import links from './links.css';
import backlinks from './backlinks.css';
import actions from './actions.css';
import pathBar from './pathBar.css';
import details from './details.css';
import diagram from './diagram.css';
import wishlist from './wishlist.css';
import reading from './reading.css';
import ghostNotes from './ghostNotes.css';
import changes from './changes.css';
import minimap from './minimap.css';

export const css = [tokens, documentCss, lists, callouts, code, tables, blocks, menus, preview, images, outline, props, links, backlinks, actions, pathBar, details, diagram, find, wishlist, reading, ghostNotes, changes, minimap].join('\n');
