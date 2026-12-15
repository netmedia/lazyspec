// The grouped "/" menu: block commands (text, headings, lists, callouts, media, table, divider, diagram, properties, toc, link to page)
// through @tiptap/suggestion, rendered in the shared popup.
import { Extension } from '@tiptap/core';
import type { Editor, Range } from '@tiptap/core';
import Suggestion, { exitSuggestion } from '@tiptap/suggestion';
import { PluginKey } from '@tiptap/pm/state';
import type { ImageRef, LinkTarget, PageRef } from '../../protocol';
import { turnInto } from '../blocks/blocks';
import { altFromName } from '../images/imgTag';
import { pickImage } from '../images/picker';
import { I, KIND_ICON } from './icons';
import { pickPage } from './pagePicker';
import { Popup, el, filterItems } from './popup';
import type { Icon } from './popup';
import { askUrl } from './prompt';
import { runToc } from '../outline/toc';
import { addPropertiesBlock } from '../props/index';
import { insertToggle } from '../markdown/nodes/details';
import { pickTemplate } from './template';
import { STARTER, TEMPLATES, insertDiagram } from '../diagram/index';
import type { MenuTemplate } from '../diagram/panels/templates';
import { addComment, toggleBookmark } from '../bookmarks/bookmarks';
import { keymapShortcut, shortcutLabel } from '../shortcuts';

interface SlashHost {
  /** Save an image file through the host (sync.ts `sendImage`). */
  saveImage(file: File): void;
  /** Ask the host for linkable pages (`listPages` → `pages`). */
  listPages(): Promise<PageRef[]>;
  /** Ask the host for images under the document's folder (`listImages` → `images`). */
  listImages(): Promise<ImageRef[]>;
  /** Project files for the URL box (`listLinkTargets`), images first there. */
  listLinkTargets(): Promise<LinkTarget[]>;
}

type Cmd = { title: string; desc: string; hint: string; keys: string; icon: Icon | (() => Icon); section: string; tone?: string; run: (e: Editor, at: number) => void };

const callout = (kind: string, title: string, desc: string, glyph: string): Cmd => ({
  title, desc, hint: '> [!]', keys: `callout alert ${kind.toLowerCase()} admonition`, icon: glyph, section: 'Callouts', tone: kind.toLowerCase(),
  run: (e) => {
    // A blockquote whose first line is "[!KIND]": the GitHub alert form the parser produces (literal newline).
    e.chain().focus().setParagraph().setBlockquote().insertContent(`[!${kind}]\n`).run();
  },
});

/** "Diagram" and the "Diagram: …" templates: a Mermaid block opened in its supported editing mode. */
const diagram = (t: MenuTemplate): Cmd => ({
  section: t.section, title: t.title, desc: t.desc, hint: '```mermaid', keys: t.keys, icon: I.diagram,
  run: (e, at) => { insertDiagram(e, at, t); },
});

export function commands(host: SlashHost, file: HTMLInputElement): Cmd[] {
  const annotations: Cmd[] = document.getElementById('editor')?.dataset.mode === 'edit' ? [
    { section: 'Navigation', title: 'Bookmark', desc: 'Toggle a bookmark at this block.',
      hint: shortcutLabel('toggle'), keys: 'bookmark pointer mark', icon: '▮', run: toggleBookmark },
    { section: 'Navigation', title: 'Comment', desc: 'Add a comment to this block.',
      hint: shortcutLabel('comment'), keys: 'comment', icon: I.comment, run: addComment },
  ] : [];
  return [
    ...annotations,
    { section: 'Basic blocks', title: 'Text', desc: 'Plain paragraph.', hint: '', keys: 'paragraph plain p normal', icon: KIND_ICON.text, run: (e) => turnInto(e, 'text') },
    { section: 'Basic blocks', title: 'Heading 1', desc: 'Big section heading.', hint: '#', keys: 'h1 title', icon: KIND_ICON.h1, run: (e) => turnInto(e, 'h1') },
    { section: 'Basic blocks', title: 'Heading 2', desc: 'Medium section heading.', hint: '##', keys: 'h2 subtitle', icon: KIND_ICON.h2, run: (e) => turnInto(e, 'h2') },
    { section: 'Basic blocks', title: 'Heading 3', desc: 'Small section heading.', hint: '###', keys: 'h3', icon: KIND_ICON.h3, run: (e) => turnInto(e, 'h3') },
    { section: 'Lists', title: 'Bulleted list', desc: 'A simple bulleted list.', hint: '-', keys: 'bullet ul unordered', icon: KIND_ICON.bullet, run: (e) => turnInto(e, 'bullet') },
    { section: 'Lists', title: 'Numbered list', desc: 'A list with numbering.', hint: '1.', keys: 'ordered ol number', icon: KIND_ICON.ordered, run: (e) => turnInto(e, 'ordered') },
    { section: 'Lists', title: 'To-do list', desc: 'Track tasks with checkboxes.', hint: '[ ]', keys: 'todo task checkbox check', icon: KIND_ICON.task, run: (e) => turnInto(e, 'task') },
    callout('NOTE', 'Note', 'Useful information to skim.', 'i'),
    callout('TIP', 'Tip', 'Helpful advice.', '✓'),
    callout('IMPORTANT', 'Important', 'Key information readers need.', '!'),
    callout('WARNING', 'Warning', 'Urgent info that needs attention.', '⚠︎'),
    callout('CAUTION', 'Caution', 'Risks or negative outcomes.', '⊘'),
    {
      section: 'Media', title: 'Image', desc: 'Upload, or pick one from this folder.', hint: 'pick', keys: 'img picture photo upload file existing folder', icon: I.upload,
      run: (e, at) => pickImage({
        anchor: e.view.coordsAtPos(at) as DOMRect, title: 'Insert image', list: host.listImages,
        upload: () => { e.commands.focus(); file.value = ''; file.click(); },
        choose: (img) => e.chain().focus().insertContentAt(at, { type: 'image', attrs: { src: img.href, alt: altFromName(img.title) } }).run(),
        onCancel: () => e.commands.focus(),
      }),
    },
    {
      section: 'Media', title: 'Image from URL', desc: 'Embed an image by link or path.', hint: '![]()', keys: 'img picture photo url link', icon: I.image,
      run: (e) => askUrl(e, 'Search images or paste a URL', '', (v) => v && e.chain().focus().setImage({ src: v }).run(), { targets: host.listLinkTargets, prefer: 'image' }),
    },
    { section: 'Advanced', title: 'Quote', desc: 'Capture a quotation.', hint: '>', keys: 'blockquote citation', icon: KIND_ICON.quote, run: (e) => turnInto(e, 'quote') },
    { section: 'Advanced', title: 'Code block', desc: 'Code with syntax highlighting.', hint: '```', keys: 'code fence pre snippet', icon: KIND_ICON.code, run: (e) => turnInto(e, 'code') },
    { section: 'Advanced', title: 'Table', desc: '3×3 table with a header row.', hint: '| |', keys: 'grid table', icon: I.table, run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run() },
    { section: 'Advanced', title: 'Divider', desc: 'Visually separate blocks.', hint: '---', keys: 'hr rule line separator', icon: I.divider, run: (e) => e.chain().focus().setHorizontalRule().run() },
    diagram(STARTER),
    ...TEMPLATES.map(diagram),
    { section: 'Advanced', title: 'Properties', desc: 'Add a property to the frontmatter.', hint: '---', keys: 'properties frontmatter yaml metadata meta tags', icon: () => '≡', run: () => addPropertiesBlock() },
    { section: 'Advanced', title: 'Table of contents', desc: 'Keep a list of links updated as you edit headings.', hint: '/toc', keys: 'toc contents outline index headings update', icon: KIND_ICON.bullet, run: (e, at) => runToc(e, at) },
    { section: 'Advanced', title: 'Link to page', desc: 'Link another markdown file.', hint: '[](.md)', keys: 'page link file mention doc', icon: I.page, run: (e, at) => pickPage(e, host.listPages, at) },
    { section: 'Advanced', title: 'Toggle', desc: 'Collapsible section, saved as <details>.', hint: '<details>', keys: 'toggle details collapse collapsible summary accordion fold', icon: () => '▸', run: (e, at) => insertToggle(e, at) },
    { section: 'Advanced', title: 'Template…', desc: 'Insert a page from a .templates folder.', hint: 'pick', keys: 'template snippet boilerplate page spec meeting decision', icon: I.page, run: (e, at) => pickTemplate(e, at) },
  ];
}

export const slashKey = new PluginKey('slashMenu');

export function slashExtension(host: SlashHost): Extension {
  const file = el('input', 'md-hidden');
  file.type = 'file';
  file.accept = 'image/*';
  file.hidden = true;
  file.addEventListener('change', () => { const f = file.files?.[0]; if (f) host.saveImage(f); });
  document.body.append(file);
  const all = commands(host, file);
  return Extension.create({
    name: 'slashMenu',
    // Handle the typed slash before BlockKeys can fall back to Digit7 on Croatian and German layouts.
    priority: 201,
    addKeyboardShortcuts() {
      return {
        [keymapShortcut('Mod+Shift+/')]: () => {
          const editor = this.editor;
          const { doc, selection } = editor.state;
          if (!editor.isEditable || selection.$from.parent.type.spec.code) return false;
          const at = selection.from;
          const popup = new Popup('md-slash', 'listbox', 'Insert block', { input: 'Find a block command…' });
          const render = () => popup.setItems(filterItems(all, popup.input!.value).map((command) => ({
            ...command,
            icon: typeof command.icon === 'function' ? command.icon() : command.icon,
            run: () => {
              popup.close();
              if (editor.state.doc !== doc) { editor.view.focus(); return; }
              editor.view.focus();
              command.run(editor, at);
            },
          })));
          popup.input!.addEventListener('input', render);
          render();
          popup.place(editor.view.coordsAtPos(at) as DOMRect);
          popup.focus(editor.view.dom);
          return true;
        },
      };
    },
    addProseMirrorPlugins() {
      return [
        Suggestion<Cmd, Cmd>({
          editor: this.editor,
          pluginKey: slashKey,
          char: '/',
          startOfLine: true,
          allow: ({ state, range }) => {
            const start = state.doc.resolve(range.from);
            return !start.parent.type.spec.code && start.parentOffset === 0 && range.to === start.end();
          },
          items: ({ query }) => filterItems(all, query),
          command: ({ editor, range, props }: { editor: Editor; range: Range; props: Cmd }) => {
            editor.chain().focus().deleteRange(range).run();
            props.run(editor, range.from);
          },
          render: () => {
            let pop: Popup | undefined;
            let hitLen = 0; // query length when there were last results
            const show = (p: { items: Cmd[]; query: string; command: (c: Cmd) => void; clientRect?: (() => DOMRect | null) | null; editor: Editor }) => {
              if (!pop) return;
              if (p.items.length) hitLen = p.query.length;
              else if (p.query.length - hitLen >= 3) { setTimeout(() => exitSuggestion(p.editor.view, slashKey), 0); }
              pop.setItems(p.items.map((c) => ({
                title: c.title, desc: c.desc, hint: c.hint, section: c.section, tone: c.tone,
                icon: typeof c.icon === 'function' ? c.icon() : c.icon,
                run: () => p.command(c),
              })));
              const r = p.clientRect?.();
              if (r) pop.place(r);
            };
            return {
              onStart: (p) => {
                hitLen = 0;
                pop = new Popup('md-slash', 'listbox', 'Insert block', {
                  anchorInput: p.editor.view.dom,
                  onClose: (reason) => { if (reason === 'outside') exitSuggestion(p.editor.view, slashKey); },
                });
                show(p);
              },
              onUpdate: (p) => show(p),
              onKeyDown: ({ event, view }) => {
                if (!pop || event.isComposing) return false;
                if (event.key === 'Tab') { exitSuggestion(view, slashKey); return true; }
                return pop.key(event);
              },
              onExit: () => { pop?.close(); pop = undefined; },
            };
          },
        }),
      ];
    },
  });
}
