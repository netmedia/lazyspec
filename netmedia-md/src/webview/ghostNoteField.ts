// Inline editor controls for a ghost note. A focus-out queues the sidecar write.
import type { GhostAction, GhostKind } from '../protocol';

const labels: Record<GhostKind, string> = { todo: 'TODO', bug: 'Bug', question: 'Question' };

export function ghostNoteField(options: {
  kind: GhostKind;
  note: string;
  draft: boolean;
  save: (kind: GhostKind, note: string) => Promise<void>;
  action: (action: GhostAction) => Promise<void>;
  cancel: () => void;
}) {
  const root = document.createElement('span');
  root.className = 'md-ghost-note md-ghost-' + options.kind;
  root.contentEditable = 'false';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Ghost note');

  const title = document.createElement('span');
  title.className = 'md-ghost-kind';
  title.textContent = labels[options.kind];
  const kind = document.createElement('select');
  kind.className = 'md-ghost-kind-select';
  kind.setAttribute('aria-label', 'Ghost note type');
  for (const [value, label] of Object.entries(labels)) kind.add(new Option(label, value));
  kind.value = options.kind;
  let activeKind = options.kind;
  kind.addEventListener('change', () => {
    const value = kind.value;
    if (value !== 'todo' && value !== 'bug' && value !== 'question') return;
    root.classList.replace('md-ghost-' + activeKind, 'md-ghost-' + value);
    activeKind = value;
  });

  const field = document.createElement('textarea');
  field.className = 'md-ghost-field';
  field.rows = 1;
  field.maxLength = 2000;
  field.value = options.note;
  field.placeholder = 'Write a ghost note…';
  field.setAttribute('aria-label', 'Ghost note text');
  const status = document.createElement('span');
  status.className = 'md-ghost-status';
  status.setAttribute('role', 'status');
  status.hidden = true;

  let saved = options.note;
  let queued: ReturnType<typeof setTimeout> | undefined;
  let saving: Promise<void> | undefined;
  let disposed = false;
  function showStatus(message: string) {
    status.textContent = message;
    status.hidden = !message;
  }
  function queue() {
    clearTimeout(queued);
    queued = setTimeout(() => { void flush(); }, 320);
  }
  async function flush(): Promise<boolean> {
    clearTimeout(queued);
    if (disposed) return false;
    if (saving) await saving;
    if (disposed) return false;
    const value = field.value.trim();
    if (!value) {
      if (options.draft) options.cancel();
      else if (field.value !== saved) {
        field.value = saved;
        showStatus('Use Delete to remove this note.');
      }
      return true;
    }
    if (value === saved) return true;
    let ok = true;
    saving = options.save(activeKind, value).then(() => {
      saved = value;
      showStatus('');
    }, error => {
      ok = false;
      if (!disposed) showStatus(error instanceof Error ? error.message : 'Could not save this ghost note.');
    });
    try { await saving; return ok; } finally { saving = undefined; }
  }

  const menuButton = document.createElement('button');
  menuButton.type = 'button';
  menuButton.className = 'md-ghost-more';
  menuButton.textContent = '⋮';
  menuButton.title = 'Ghost note actions';
  menuButton.setAttribute('aria-label', menuButton.title);
  menuButton.setAttribute('aria-expanded', 'false');
  menuButton.setAttribute('aria-haspopup', 'menu');
  const menu = document.createElement('span');
  menu.className = 'md-pop md-ghost-menu';
  menu.setAttribute('role', 'menu');
  menu.setAttribute('aria-label', 'Ghost note actions');
  menu.hidden = true;

  let menuTracking: AbortController | undefined;
  function setMenu(open: boolean) {
    menu.hidden = !open;
    menuButton.setAttribute('aria-expanded', String(open));
    if (!open) { menuTracking?.abort(); menuTracking = undefined; }
  }
  function positionMenu() {
    const rect = menuButton.getBoundingClientRect();
    const left = Math.max(4, Math.min(rect.right - menu.offsetWidth, window.innerWidth - menu.offsetWidth - 4));
    const top = rect.bottom + menu.offsetHeight + 4 <= window.innerHeight
      ? rect.bottom + 4 : Math.max(4, rect.top - menu.offsetHeight - 4);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }
  function openMenu() {
    if (!menu.hidden) return;
    setMenu(true);
    positionMenu();
    menuTracking = new AbortController();
    window.addEventListener('scroll', positionMenu, { capture: true, passive: true, signal: menuTracking.signal });
    window.addEventListener('resize', positionMenu, { signal: menuTracking.signal });
    menu.querySelector('button')?.focus({ preventScroll: true });
  }
  menuButton.addEventListener('click', () => {
    if (menu.hidden) openMenu();
    else setMenu(false);
  });
  menuButton.addEventListener('keydown', event => {
    if (event.key !== 'ArrowDown') return;
    event.preventDefault();
    openMenu();
  });
  menu.addEventListener('keydown', event => {
    const buttons = Array.from(menu.querySelectorAll('button'));
    const index = buttons.findIndex(button => button === document.activeElement);
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!step && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? buttons.length - 1
      : (index + step + buttons.length) % buttons.length;
    buttons[next]?.focus();
  });
  for (const [action, label] of [['resolve', 'Resolve'], ['delete', 'Delete']] as const) {
    const item = document.createElement('button');
    item.type = 'button';
    item.textContent = label;
    item.setAttribute('role', 'menuitem');
    item.addEventListener('click', () => {
      clearTimeout(queued);
      setMenu(false);
      void (async () => {
        if (saving) await saving;
        if (action === 'resolve' && !await flush()) return;
        await options.action(action);
      })().catch(error => showStatus(error instanceof Error ? error.message : 'Ghost note action failed.'));
    });
    menu.append(item);
  }

  root.append(options.draft ? kind : title, field);
  if (!options.draft) root.append(menuButton, menu);
  root.append(status);

  root.addEventListener('focusin', () => clearTimeout(queued));
  root.addEventListener('focusout', event => {
    if (event.relatedTarget instanceof Node && root.contains(event.relatedTarget)) return;
    setMenu(false);
    queue();
  });
  field.addEventListener('input', () => showStatus(''));
  root.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (!menu.hidden) { setMenu(false); menuButton.focus(); }
      else if (options.draft) options.cancel();
      else field.blur();
    }
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      field.blur();
    }
  });

  return {
    root,
    focus: () => field.focus({ preventScroll: true }),
    flush,
    sync(value: string) {
      if (saved === value) return;
      if (field.value === saved && !saving) field.value = value;
      saved = value;
    },
    dispose() {
      disposed = true;
      setMenu(false);
      clearTimeout(queued);
    },
  };
}
