// The /template picker: filter, insert filled markdown at the caret, empty state.
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { Editor } from '@tiptap/core';

const posted = vi.hoisted(() => [] as any[]);
vi.hoisted(() => { (globalThis as any).acquireVsCodeApi = () => ({ postMessage: (m: any) => posted.push(m) }); });

import { pickTemplate } from '../src/webview/menus/template';
import { parse } from '../src/webview/markdown/markdown';
import { extensions } from '../src/webview/markdown/schema';

// jsdom has no layout: give ranges empty geometry so ProseMirror can compute coordinates
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
Range.prototype.getBoundingClientRect = () => new DOMRect();

const reply = (data: any) => setTimeout(() => window.dispatchEvent(new MessageEvent('message', { data })), 0);
// the bridge's listener is installed by onHostMessage (sync.ts); install the same routing for the test
import { onHostMessage } from '../src/webview/bridge';
onHostMessage(() => {});

const editors: Editor[] = [];
function editorFor(md: string) {
  const e = new Editor({ element: document.body.appendChild(document.createElement('div')), extensions: extensions(), content: '' });
  e.commands.setContent(parse(md), { emitUpdate: false });
  editors.push(e);
  return e;
}
const tick = () => new Promise((r) => setTimeout(r, 20));
const REF = { title: 'Notes', detail: '.templates/notes.md', path: 'file:///w/.templates/notes.md', description: 'Attendees' };

describe('pickTemplate', () => {
  // a popup left over from the previous test would answer this test's queries
  beforeEach(() => document.querySelectorAll('.md-pop').forEach((n) => n.remove()));
  // a previous test's editor still has a delayed focus() pending: destroyed, it can't steal focus (the picker closes on blur)
  afterEach(async () => { editors.splice(0).forEach((e) => e.destroy()); await new Promise((r) => setTimeout(r, 30)); });

  it('lists templates, inserts the filled body at the position', async () => {
    posted.length = 0;
    const e = editorFor('# My page\n\nend');
    const at = e.state.doc.child(0).nodeSize; // between the heading and the paragraph
    pickTemplate(e, at);
    expect(posted[0].type).toBe('listTemplates');
    reply({ type: 'templates', requestId: posted[0].requestId, templates: [REF] });
    await tick();
    const rows = document.querySelectorAll('.md-templates .md-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Notes');
    (rows[0] as HTMLElement).click();
    await tick();
    expect(posted[1]).toMatchObject({ type: 'readTemplate', path: REF.path });
    reply({ type: 'template', requestId: posted[1].requestId, markdown: '---\ntitle: x\n---\n## {{title}} on {{date}}\n\n- [ ] item\n' });
    await tick();
    const doc = e.state.doc;
    expect(doc.child(1).type.name).toBe('heading');
    expect(doc.child(1).textContent).toMatch(/^My page on \d{4}-\d{2}-\d{2}$/);
    expect(doc.child(2).type.name).toBe('taskList');
    expect(doc.lastChild!.textContent).toBe('end');
    expect(document.querySelector('.md-templates')).toBeNull();
  });

  it('shows an empty state with the folder hint', async () => {
    posted.length = 0;
    const e = editorFor('x');
    pickTemplate(e, 1);
    reply({ type: 'templates', requestId: posted[0].requestId, templates: [] });
    // the reply is async (bridge → popup render): poll instead of a single tick, which raced under full-suite load
    await vi.waitFor(() => expect(document.querySelector('.md-templates .md-empty')?.textContent).toMatch(/No templates.*\.templates folder/));
    document.querySelector('.md-templates input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
});
