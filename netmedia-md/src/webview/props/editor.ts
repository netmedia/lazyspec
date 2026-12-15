// Properties editor UI: renders the rows for the parsed frontmatter and turns each edit into one yamlLines call that is
// written through setFrontmatter. DOM is built with textContent only; the YAML text itself is only ever edited by yamlLines.
import { ariaShortcut, shortcutLabel } from '../shortcuts';
import { showSourceBeside } from '../sync';
import { addProp, deleteProp, parseProps, renameKey, setValue, type Prop, type PropKind } from './yamlLines';

type Focus = { key: string; part: 'key' | 'value' } | 'add';
const KINDS: Exclude<PropKind, 'complex'>[] = ['text', 'number', 'date', 'checkbox', 'tags'];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** An <input> that commits on Enter/blur/change and reverts on Escape; `commit` returns false to reject (reverts). */
function textInput(value: string, label: string, commit: (v: string) => boolean | void, type = 'text'): HTMLInputElement {
  const input = el('input', 'md-pinput');
  input.type = type;
  input.value = value;
  input.setAttribute('aria-label', label);
  input.spellcheck = false;
  let base = value;
  const done = () => {
    if (input.value === base) return;
    if (commit(input.value) === false) input.value = base;
    else base = input.value;
  };
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); done(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.value = base; }
  });
  input.addEventListener('blur', done);
  input.addEventListener('change', done);
  return input;
}

export function createEditor(root: HTMLElement, setFrontmatter: (t: string) => void) {
  let fm = '';
  let adding = false;

  const write = (next: string | null, focus?: Focus, redraw = true): boolean => {
    if (next === null) return false;
    if (next !== fm) {
      fm = next;
      setFrontmatter(next);
      if (redraw) render(focus);
      else summary(parseProps(fm));
    }
    return true;
  };

  function tagsControl(p: Prop): HTMLElement {
    const box = el('div', 'md-ptags');
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', `${p.key} tags`);
    const input = el('input', 'md-pinput md-ptag-input');
    const setTags = (items: string[]) => {
      if (!write(setValue(fm, p.index, items), undefined, false)) return;
      if (document.activeElement !== input && box.contains(document.activeElement)) input.focus({ preventScroll: true });
      p.items = items;
      drawChips();
    };
    const drawChips = () => {
      box.querySelectorAll('.md-ptag').forEach((chip) => chip.remove());
      p.items.forEach((tag, i) => {
        const chip = el('span', 'md-ptag');
        const remove = el('button', 'md-ptag-x', '×');
        remove.type = 'button';
        remove.setAttribute('aria-label', `Remove tag ${tag}`);
        remove.addEventListener('click', () => setTags(p.items.filter((_, j) => j !== i)));
        chip.append(el('span', undefined, tag), remove);
        box.insertBefore(chip, input);
      });
      input.placeholder = p.items.length ? '' : 'Add tag';
    };
    input.setAttribute('aria-label', `Add tag to ${p.key}`);
    const add = () => {
      const v = input.value.trim().replace(/,$/, '').trim();
      if (!v) { input.value = ''; return; }
      input.value = '';
      setTags([...p.items, v]);
    };
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); e.stopPropagation(); add(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); input.value = ''; }
      else if (e.key === 'Backspace' && !input.value && p.items.length) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) setTags(p.items.slice(0, -1));
      }
    });
    input.addEventListener('blur', add);
    input.addEventListener('change', add);
    box.append(input);
    drawChips();
    return box;
  }

  function valueControl(p: Prop): HTMLElement {
    const set = (v: string) => write(setValue(fm, p.index, v), undefined, false);
    if (p.kind === 'checkbox') {
      const cb = el('input', 'md-pcheck');
      cb.type = 'checkbox';
      cb.checked = p.value === 'true';
      cb.setAttribute('aria-label', p.key);
      cb.addEventListener('change', () => set(cb.checked ? 'true' : 'false'));
      return cb;
    }
    if (p.kind === 'tags') return tagsControl(p);
    if (p.kind === 'complex') {
      const box = el('div', 'md-pcomplex');
      const preview = el('span', 'md-pcomplex-text', p.raw.replace(/\s+/g, ' '));
      preview.title = p.raw;
      const btn = el('button', 'md-pbtn', 'Edit in source');
      btn.type = 'button';
      btn.title = `Edit in source (${shortcutLabel('showSource')})`;
      btn.setAttribute('aria-keyshortcuts', ariaShortcut('showSource'));
      btn.addEventListener('click', showSourceBeside);
      box.append(preview, btn);
      return box;
    }
    const type = p.kind === 'text' ? 'text' : p.kind;
    return textInput(p.value, p.key, (v) => {
      if (p.kind === 'number' && v.trim() && !/^-?(0|[1-9]\d*)(\.\d+)?$/.test(v.trim())) return false;
      return set(v.trim() === v || p.kind === 'text' ? v : v.trim());
    }, type);
  }

  function addForm(): HTMLElement {
    const form = el('form', 'md-padd-form');
    const key = el('input', 'md-pinput');
    key.placeholder = 'Property name';
    key.setAttribute('aria-label', 'New property name');
    key.spellcheck = false;
    const type = el('select', 'md-pselect');
    type.setAttribute('aria-label', 'New property type');
    for (const k of KINDS) type.append(Object.assign(el('option', undefined, k), { value: k }));
    const ok = el('button', 'md-pbtn', 'Add');
    ok.type = 'submit';
    const cancel = el('button', 'md-pbtn', 'Cancel');
    cancel.type = 'button';
    const close = () => { adding = false; render('add'); };
    cancel.addEventListener('click', close);
    form.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const next = addProp(fm, key.value, type.value as Exclude<PropKind, 'complex'>);
      if (next === null) { key.setCustomValidity(key.value.trim() ? 'That name is already used' : 'Enter a name'); key.reportValidity(); return; }
      adding = false;
      write(next, { key: key.value.trim(), part: 'value' });
    });
    key.addEventListener('input', () => key.setCustomValidity(''));
    form.append(key, type, ok, cancel);
    queueMicrotask(() => key.focus());
    return form;
  }

  function render(focus?: Focus) {
    const props = parseProps(fm);
    const rows = el('div', 'md-prows');
    for (const p of props) {
      const row = el('div', 'md-prow');
      row.dataset.key = p.key;
      const k = textInput(p.key, `Property name (${p.kind})`, (name) => {
        if (!write(renameKey(fm, p.index, name), undefined, false)) return false;
        k.value = p.key = name.trim();
        row.dataset.key = p.key;
        del.title = `Delete ${p.key}`;
        del.setAttribute('aria-label', `Delete property ${p.key}`);
        if (p.kind === 'tags') {
          v.setAttribute('aria-label', `${p.key} tags`);
          v.querySelector('input')?.setAttribute('aria-label', `Add tag to ${p.key}`);
        } else if (v instanceof HTMLInputElement) v.setAttribute('aria-label', p.key);
        return true;
      });
      k.classList.add('md-pkey');
      k.dataset.part = 'key';
      const v = valueControl(p);
      v.dataset.part = 'value';
      const del = el('button', 'md-pdel', '×');
      del.type = 'button';
      del.title = `Delete ${p.key}`;
      del.setAttribute('aria-label', `Delete property ${p.key}`);
      del.addEventListener('click', () => {
        const i = props.indexOf(p);
        const adjacent = props[i + 1] ?? props[i - 1];
        write(deleteProp(fm, p.index), adjacent ? { key: adjacent.key, part: 'key' } : 'add');
      });
      row.append(k, v, del);
      rows.append(row);
    }
    const foot = adding ? addForm() : el('button', 'md-pbtn md-padd', '+ Add property');
    if (foot instanceof HTMLButtonElement) {
      foot.type = 'button';
      foot.addEventListener('click', () => { adding = true; render(); });
    }
    root.replaceChildren(rows, foot);
    if (focus === 'add') (root.querySelector('.md-padd') as HTMLElement | null)?.focus();
    else if (focus) {
      const row = [...root.querySelectorAll<HTMLElement>('.md-prow')].find((r) => r.dataset.key === focus.key);
      const part = row?.querySelector<HTMLElement>(`[data-part="${focus.part}"]`);
      (part?.matches('input,button') ? part : part?.querySelector<HTMLElement>('input'))?.focus();
    }
    summary(props);
  }

  let onSummary: (props: Prop[]) => void = () => {};
  const summary = (props: Prop[]) => onSummary(props);

  return {
    /** Shows `frontmatter` (full text incl. fences); skips the rebuild when it is already shown (keeps focus and drafts). */
    set(frontmatter: string) {
      if (frontmatter === fm && root.childElementCount) return;
      fm = frontmatter;
      render();
    },
    startAdding() { adding = true; render(); },
    isEditing: () => root.contains(document.activeElement),
    current: () => fm,
    onSummary(fn: (props: Prop[]) => void) { onSummary = fn; },
    write,
  };
}
