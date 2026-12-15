// In-place rename: one text input laid over a label on the canvas stage. Reads and writes the label through `value` only
// (never markup). `<br/>` in a label shows as " / " while editing and is restored on commit. Enter/blur commit, Escape cancels;
// every key stops here so neither ProseMirror nor the VS Code workbench sees it (⌘S excepted, so saving still works).
import { matchesLetter } from '../../shortcuts';

export const toEditable = (label: string) => label.replace(/<br\s*\/?>/gi, ' / ');
export const fromEditable = (text: string) => text.trim().replace(/ \/ /g, '<br/>');

/** ⌘S / Ctrl+S: text fields commit and let it through to the document save (sync.ts) instead of stopping it. */
export const isSaveKey = (e: KeyboardEvent): boolean => (e.metaKey || e.ctrlKey) && !e.altKey && matchesLetter(e, 'S');

export interface InlineBox { left: number; top: number; width: number; height: number }

/** Keep the rename field over the label and inside the visible pane. */
export function positionRename(input: HTMLInputElement, stage: HTMLElement, box: InlineBox) {
  const pane = stage.getBoundingClientRect();
  const width = Math.min(Math.max(160, box.width), window.innerWidth - 16);
  const left = Math.min(Math.max(8, pane.left + box.left + (box.width - width) / 2), window.innerWidth - width - 8);
  const top = Math.min(Math.max(8, pane.top + box.top + box.height / 2 - 16), window.innerHeight - 40);
  Object.assign(input.style, { left: `${left - pane.left}px`, top: `${top - pane.top}px`, width: `${width}px` });
}

/** Enter and Escape return control to the canvas. Blur leaves focus with the next target. */
export function renameInline(stage: HTMLElement, box: InlineBox, label: string,
  done: (label: string | null, keyboard: boolean) => void,
  options: { name: string; allowEmpty?: boolean },
) {
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'md-dg-rename';
  input.setAttribute('aria-label', options.name);
  const original = toEditable(label);
  input.value = original;
  positionRename(input, stage, box);
  let finished = false;
  const finish = (ok: boolean, keyboard = false) => {
    if (finished) return;
    finished = true;
    const next = fromEditable(input.value);
    input.remove();
    done(ok && (next || options.allowEmpty) && input.value.trim() !== original.trim() ? next : null, keyboard);
  };
  input.addEventListener('keydown', (e) => {
    if (isSaveKey(e)) { finish(true, true); return; } // commit, then let ⌘S save
    e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      if (fromEditable(input.value) || options.allowEmpty) finish(true, true);
      else {
        input.setCustomValidity('Enter a label.');
        input.reportValidity();
      }
    } else if (e.key === 'Escape') { e.preventDefault(); finish(false, true); }
  });
  input.addEventListener('input', () => input.setCustomValidity(''));
  input.addEventListener('blur', () => finish(true));
  stage.append(input);
  input.focus({ preventScroll: true });
  input.select();
  return { input, discard: () => finish(false) };
}
