// Keyboard-accessible annotation editor and comment thread, hosted by the gutter widget.
import { annotationCanResolve, ANNOTATION_TYPES, type AnnotationType, type BookmarkAnchor, type BookmarkMessage } from '../../protocol';

export interface AnnotationActions {
  edit(id: string): void;
  remove(id: string): void;
  reattach(id: string): void;
  next(id: string): void;
  save(anchor: BookmarkAnchor, revision: number): void;
  reply(id: string, text: string): void;
  reviewSuggestion?(id: string, action: 'apply' | 'discard' | 'preview'): void;
  saveSuggestion?(request: Extract<BookmarkMessage, { type: 'suggestionSave' }>): void;
}

type Mode = 'add' | 'edit' | 'setType';

function button(label: string, click: () => void, cls?: string) {
  const control = document.createElement('button');
  control.type = 'button';
  control.textContent = label;
  if (cls) control.className = cls;
  control.addEventListener('click', click);
  return control;
}

function field(title: string, input: HTMLInputElement | HTMLTextAreaElement) {
  const label = document.createElement('label');
  label.className = 'md-annotation-field';
  const caption = document.createElement('span');
  caption.textContent = title;
  label.append(caption, input);
  return label;
}

export function annotationPopover(anchor: BookmarkAnchor, revision: number, mode: Mode, actions: AnnotationActions, close: (focus: boolean) => void) {
  const root = document.createElement('form');
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-label', mode === 'add' ? 'Add annotation' : 'Edit annotation');
  root.className = 'md-pop md-annotation-popover';
  root.contentEditable = 'false';
  const types = document.createElement('fieldset');
  const legend = document.createElement('legend');
  legend.textContent = 'Type';
  types.append(legend);
  let selected = anchor.type ?? 'bookmark';
  const radios = new Map<AnnotationType, HTMLInputElement>();
  for (const type of ANNOTATION_TYPES) {
    if (type === 'suggestion') continue;
    const label = document.createElement('label');
    const radio = document.createElement('input');
    radio.type = 'radio';
    radio.name = 'annotation-type';
    radio.value = type;
    radio.checked = selected === type;
    const title = document.createElement('span');
    title.textContent = type[0].toUpperCase() + type.slice(1);
    label.append(radio, title);
    types.append(label);
    radios.set(type, radio);
    radio.addEventListener('change', () => { selected = type; updateCommentControls(); });
  }
  const name = document.createElement('input');
  name.type = 'text';
  name.maxLength = 60;
  name.value = anchor.name ?? '';
  const note = document.createElement('textarea');
  note.rows = 3;
  note.maxLength = 16_384;
  note.value = anchor.note ?? '';
  const thread = document.createElement('div');
  thread.className = 'md-annotation-thread';
  const history = document.createElement('div');
  function syncReplies(value: BookmarkAnchor) {
    history.replaceChildren();
    for (const reply of value.replies ?? []) {
      const row = document.createElement('div');
      row.className = 'md-annotation-reply';
      const by = document.createElement('small');
      by.textContent = `${reply.author} · ${reply.date}`;
      const body = document.createElement('div');
      body.textContent = reply.text;
      row.append(by, body);
      history.append(row);
    }
  }
  syncReplies(anchor);
  const reply = document.createElement('textarea');
  reply.rows = 2;
  reply.maxLength = 16_384;
  const send = button('Post reply', () => {
    if (!reply.value.trim()) return;
    actions.reply(anchor.id, reply.value.trim());
    reply.value = '';
    send.disabled = true;
  });
  send.disabled = true;
  reply.addEventListener('input', () => { send.disabled = !reply.value.trim(); });
  thread.append(history, field('Reply', reply), send);

  function save(status = anchor.status) {
    if (submit.disabled) return;
    const updated: BookmarkAnchor = {
      ...anchor, type: selected, name: name.value.trim().slice(0, 60) || undefined, note: note.value || undefined,
      status: annotationCanResolve(selected) ? (status ?? 'open') : undefined,
    };
    close(true);
    actions.save(updated, revision);
  }
  const status = button(anchor.status === 'resolved' ? 'Reopen' : 'Resolve', () => save(anchor.status === 'resolved' ? 'open' : 'resolved'));
  const commands = document.createElement('div');
  commands.className = 'md-annotation-actions';
  if (mode !== 'add') commands.append(
    button('Remove', () => { close(true); actions.remove(anchor.id); }, 'md-annotation-remove'),
    button('Jump to next', () => { close(true); actions.next(anchor.id); }), status,
  );
  const reattach = button('Re-attach here', () => { close(true); actions.reattach(anchor.id); });
  reattach.hidden = mode === 'add' || !anchor.detached;
  commands.append(reattach);
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = 'Save';
  submit.className = 'md-annotation-save';
  commands.append(button('Cancel', () => close(true)), submit);
  const notice = document.createElement('span');
  notice.setAttribute('role', 'status');
  root.append(types, field('Name', name), field('Note', note), thread, notice, commands);
  function updateCommentControls() {
    thread.hidden = mode === 'add' || selected !== 'comment' || anchor.type !== 'comment';
    status.hidden = mode === 'add' || !annotationCanResolve(selected);
  }
  updateCommentControls();
  root.addEventListener('submit', event => { event.preventDefault(); save(); });
  root.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') { event.preventDefault(); close(true); }
    if (event.key === 'Enter' && (event.target === name || (event.metaKey || event.ctrlKey) && event.target instanceof HTMLTextAreaElement)) {
      event.preventDefault();
      if (event.target === reply) send.click(); else save();
    }
  });
  function sync(next: BookmarkAnchor, nextRevision: number) {
    const externallyChanged = (original: string, remote: string, local: string) =>
      original !== remote && local !== original && local !== remote;
    if (externallyChanged(anchor.name ?? '', next.name ?? '', name.value) ||
        externallyChanged(anchor.note ?? '', next.note ?? '', note.value) ||
        externallyChanged(anchor.type ?? 'bookmark', next.type ?? 'bookmark', selected)) {
      notice.textContent = 'This annotation changed elsewhere. Reopen it to edit the latest version.';
      submit.disabled = true;
      status.disabled = true;
      return;
    }
    if (name.value === (anchor.name ?? '')) name.value = next.name ?? '';
    if (note.value === (anchor.note ?? '')) note.value = next.note ?? '';
    if (selected === (anchor.type ?? 'bookmark')) selected = next.type ?? 'bookmark';
    radios.get(selected)!.checked = true;
    if (next.replies !== anchor.replies) syncReplies(next);
    reattach.hidden = mode === 'add' || !next.detached;
    status.textContent = next.status === 'resolved' ? 'Reopen' : 'Resolve';
    anchor = next;
    revision = nextRevision;
    updateCommentControls();
  }
  return { root, sync, focus() {
    if (mode === 'setType') radios.get(selected)?.focus({ preventScroll: true });
    else { name.focus({ preventScroll: true }); name.select(); }
  } };
}
