// Render review cards and the inline proposal editor as content-independent widgets.
import { Lexer, type Token, type Tokens } from 'marked';
import { MAX_SUGGESTION_TEXT, type BookmarkAnchor } from '../../protocol';

type Action = 'apply' | 'discard' | 'preview';
export interface SuggestionCardActions {
  edit(id: string): void;
  review(id: string, action: Action): void;
}

function control(label: string, click: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', click);
  return button;
}

const tags: Partial<Record<string, keyof HTMLElementTagNameMap>> = {
  paragraph: 'div', heading: 'strong', blockquote: 'div', strong: 'strong', em: 'em', del: 's',
  codespan: 'code', code: 'div', br: 'br', hr: 'hr', list_item: 'div', link: 'span', image: 'span',
};

function markdown(parent: HTMLElement, tokens: readonly Token[], depth = 0) {
  if (depth > 16) return;
  for (const token of tokens) {
    if (token.type === 'space') continue;
    const value = token as Tokens.Generic;
    const text = typeof value.text === 'string' ? value.text : value.raw;
    if (token.type === 'list') {
      const list = document.createElement('div');
      list.setAttribute('role', 'list');
      list.className = value.ordered ? 'md-suggestion-ordered' : 'md-suggestion-list';
      markdown(list, (token as Tokens.List).items, depth + 1);
      parent.append(list);
    } else {
      const tag = tags[token.type];
      const children = value.tokens;
      if (!tag) {
        if (children) markdown(parent, children, depth + 1);
        else parent.append(text);
        continue;
      }
      const element = document.createElement(tag);
      if (tag === 'div') element.className = 'md-suggestion-token-' + token.type;
      if (token.type === 'list_item') element.setAttribute('role', 'listitem');
      if (children) markdown(element, children, depth + 1);
      else if (tag !== 'br' && tag !== 'hr') element.textContent = text;
      parent.append(element);
    }
  }
}

export function suggestionCard(anchor: BookmarkAnchor, actions: SuggestionCardActions, onEdit = () => actions.edit(anchor.id)) {
  const root = document.createElement('div');
  root.className = 'md-suggestion-card';
  root.contentEditable = 'false';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', anchor.name || 'Suggested edit');
  const by = document.createElement('small');
  by.textContent = anchor.suggestion?.author || 'Unknown author';
  const proposed = document.createElement('div');
  proposed.className = 'md-suggestion-preview';
  const text = anchor.suggestion?.proposed ?? '';
  if (text) {
    try { markdown(proposed, Lexer.lex(text.slice(0, 2048))); }
    catch { proposed.textContent = text.slice(0, 2048); }
    if (text.length > 2048) proposed.append('…');
  } else proposed.textContent = 'Delete the original text';
  root.append(by, proposed);
  if (anchor.note) {
    const reason = document.createElement('div');
    reason.className = 'md-suggestion-reason';
    reason.textContent = anchor.note;
    root.append(reason);
  }
  if (anchor.suggestion?.stale) {
    const stale = document.createElement('div');
    stale.className = 'md-suggestion-stale';
    stale.textContent = anchor.suggestion.current ? 'Original text changed. Review the diff before applying.' : 'Original passage could not be located.';
    root.append(stale);
  }
  const commands = document.createElement('div');
  commands.className = 'md-annotation-actions';
  const apply = control('Apply', () => actions.review(anchor.id, 'apply'));
  const preview = control('Preview', () => actions.review(anchor.id, 'preview'));
  apply.disabled = preview.disabled = !anchor.suggestion?.current;
  commands.append(apply, control('Discard', () => actions.review(anchor.id, 'discard')), preview, control('Edit', onEdit));
  root.append(commands);
  root.addEventListener('keydown', event => event.stopPropagation());
  return root;
}

function field(title: string, value: string, limit: number, rows: number) {
  const label = document.createElement('label');
  label.className = 'md-annotation-field';
  const input = document.createElement('textarea');
  input.value = value;
  input.maxLength = limit;
  input.rows = rows;
  label.append(title, input);
  return { label, input };
}

export function suggestionEditor(anchor: BookmarkAnchor, mode: 'add' | 'edit', save: (proposed: string, reason: string) => void, close: (focus: boolean) => void) {
  const root = document.createElement('form');
  root.className = 'md-pop md-annotation-popover md-suggestion-editor';
  root.contentEditable = 'false';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', mode === 'add' ? 'Suggest Edit' : 'Edit Suggestion');
  const proposed = field('Proposed Markdown', anchor.suggestion?.proposed ?? '', MAX_SUGGESTION_TEXT, 4);
  const reason = field('Reason (optional)', anchor.note ?? '', 16_384, 2);
  const commands = document.createElement('div');
  commands.className = 'md-annotation-actions';
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'md-annotation-save';
  submit.textContent = 'Save Suggestion';
  commands.append(control('Cancel', () => close(true)), submit);
  root.append(proposed.label, reason.label, commands);
  root.addEventListener('submit', event => {
    event.preventDefault();
    if (!submit.disabled) save(proposed.input.value, reason.input.value);
  });
  root.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); close(true); }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); root.requestSubmit(); }
  });
  const notice = document.createElement('span');
  notice.setAttribute('role', 'status');
  root.insertBefore(notice, commands);
  return { root, focus() { proposed.input.focus({ preventScroll: true }); proposed.input.select(); },
    sync(next: BookmarkAnchor) {
      if (next.suggestion?.proposed !== anchor.suggestion?.proposed || next.note !== anchor.note) {
        submit.disabled = true;
        notice.textContent = 'This suggestion changed elsewhere. Reopen it to edit the latest version.';
      }
    },
  };
}
