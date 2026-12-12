// Frontmatter "Properties" block above the page: one collapsed summary line, expandable into an inline editor.
// Rows are edited line-by-line by yamlLines (never a whole-YAML re-dump) and written through `setFrontmatter`.
import { recoverFrontmatter } from '../sync';
import { createEditor } from './editor';
import { emptyFrontmatter } from './yamlLines';

type Strip = { el: HTMLElement; show: (frontmatter: string) => void; commitFocused: () => void };
let active: { add: () => void } | undefined;

export function propsStrip(setFrontmatter: (text: string) => void): Strip {
  const root = document.createElement('section');
  root.className = 'md-props';
  root.hidden = true;
  root.setAttribute('aria-label', 'Document properties');
  const head = document.createElement('button');
  head.type = 'button';
  head.className = 'md-props-head';
  const chevron = document.createElement('span');
  chevron.className = 'md-props-chev';
  chevron.setAttribute('aria-hidden', 'true');
  const label = document.createElement('span');
  label.className = 'md-props-label';
  label.textContent = 'Properties';
  const sum = document.createElement('span');
  sum.className = 'md-props-sum';
  head.append(chevron, label, sum);
  const body = document.createElement('div');
  body.className = 'md-props-body';
  root.append(head, body);

  let open = false; // per session only
  const apply = () => {
    head.setAttribute('aria-expanded', String(open));
    body.hidden = !open;
    root.classList.toggle('open', open);
    sum.hidden = open;
  };
  head.addEventListener('click', () => { open = !open; apply(); });
  apply();

  // External changes win (as in sync.ts): a draft committed against frontmatter that changed meanwhile is dropped.
  let held: string | undefined;
  const ed = createEditor(body, (text) => {
    if (held === undefined) setFrontmatter(text);
    else recoverFrontmatter(text);
  });
  ed.onSummary((props) => { sum.textContent = props.length ? ' · ' + props.map((p) => p.key).join(' · ') : ''; });
  // An external change while a property input has focus would replace the input under the user (draft lost, or a blur
  // writing the draft into the wrong key). Hold it and render once focus leaves the Properties block.
  const show = (frontmatter: string) => {
    if (ed.isEditing()) { held = frontmatter === ed.current() ? undefined : frontmatter; return; }
    held = undefined;
    root.hidden = !frontmatter;
    if (frontmatter) ed.set(frontmatter);
  };
  root.addEventListener('focusout', () => setTimeout(() => { if (held !== undefined && !ed.isEditing()) show(held); }));
  active = {
    add() {
      if (!ed.current()) { ed.write(emptyFrontmatter()); show(emptyFrontmatter()); }
      open = true; apply(); ed.startAdding();
    },
  };
  const commitFocused = () => {
    const input = document.activeElement;
    if (ed.isEditing() && input instanceof HTMLInputElement) input.dispatchEvent(new Event('change'));
  };
  return { el: root, show, commitFocused };
}

/** For the `/` menu: ensures the document has a Properties block and opens its "add property" row. */
export function addPropertiesBlock() { active?.add(); }
