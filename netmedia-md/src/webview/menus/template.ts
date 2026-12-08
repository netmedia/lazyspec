// `/template` picker: list `.templates/*.md` (asked from the host), filter by typing, insert the chosen body at the caret.
// `{{date}}` and `{{title}}` are filled in; the template's own frontmatter is dropped (the page keeps its properties).
import type { Editor } from '@tiptap/core';
import { listTemplates, readTemplate } from '../bridge';
import { collectHeadings } from '../outline/headings';
import { parse } from '../markdown/markdown';
import { fillTemplate, today } from '../../shared/templates';
import { toast } from '../toast';
import { I } from './icons';
import { Popup, filterItems } from './popup';
import type { TemplateRef } from '../../protocol';

/** Markdown of a template as it is inserted into `editor`'s page. */
export const templateBody = (editor: Editor, md: string) =>
  fillTemplate(md, { date: today(), title: collectHeadings(editor.state.doc)[0]?.text ?? '' });

export function pickTemplate(editor: Editor, at: number) {
  const p = new Popup('md-slash md-templates', 'listbox', 'Insert template', { input: 'Search templates…', onClose: (reason) => { if (reason === 'escape') editor.view.focus(); } });
  p.input!.addEventListener('blur', () => setTimeout(() => p.close(), 0));
  p.setItems([], 'Loading…');
  p.place(editor.view.coordsAtPos(at) as DOMRect);
  p.focus();
  let templates: TemplateRef[] = [];
  const insert = async (t: TemplateRef) => {
    p.onClose = undefined;
    p.close();
    const picked = editor.state.doc; // `at` is only valid for this document
    const md = await readTemplate(t.path);
    if (md === null) { editor.commands.focus(); toast('Could not read the template'); return; }
    if (editor.state.doc !== picked) { editor.commands.focus(); toast('The page changed while loading. Insert the template again.'); return; }
    const content = parse(templateBody(editor, md).replace(/\r\n/g, '\n'));
    editor.chain().focus().insertContentAt(Math.min(at, editor.state.doc.content.size), content.content ?? []).run();
  };
  const draw = () => {
    const items = templates.map((t) => ({ title: t.title, keys: `${t.detail} ${t.description}`, desc: t.description || t.detail, icon: I.page(), run: () => void insert(t) }));
    p.setItems(filterItems(items, p.input!.value).slice(0, 50), templates.length ? 'No matching templates' : 'No templates. Add .md files to a .templates folder next to this page or at the workspace root.');
  };
  p.input!.addEventListener('input', draw);
  listTemplates().then((list) => { templates = list; if (!p.closed) draw(); });
}
