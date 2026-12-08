// The "Lanes" header menu of the visual diagram editor: every lane (subgraph) with a rename field, and a field to add one.
// Lane assignment of a step stays in the step inspector. Each commit is one `edit` (a pure model op); text goes in through
// `value` only. Text fields stop every key (sync.ts rule) except ⌘S, which commits the field and passes on to the save.
import { addLane, renameLane, setLaneBackground } from '../model/ops';
import { canStyleLane, LANE_BACKGROUNDS, type LaneBackground } from '../model/laneBackground';
import type { Graph, OpResult } from '../model/types';
import { isSaveKey } from '../canvas/inline';

/** Keys of a text field: ⌘S runs `save` and propagates; Enter runs `enter`; everything else stops here (Escape bubbles to close). */
export function fieldKeys(input: HTMLInputElement, enter: () => void, save: () => void = () => {}) {
  input.addEventListener('keydown', (e) => {
    if (isSaveKey(e)) { save(); return; }
    if (e.key === 'Escape') return; // the popover / editor closes
    e.stopPropagation();
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); enter(); }
  });
}

export const plainLabel = (label: string) => label.replace(/<br\s*\/?>/gi, ' ');

/** The lanes menu content for `g`; `edit` applies one op. */
export function buildLanes(g: Graph, edit: (op: (g: Graph) => Graph | OpResult) => void): HTMLElement {
  const box = document.createElement('div');
  box.className = 'md-dg-lanes';
  const head = Object.assign(document.createElement('div'), { className: 'md-dg-picker-head', textContent: 'Groups' });
  box.append(head);
  if (!g.lanes.length) box.append(Object.assign(document.createElement('p'), { className: 'md-dg-empty', textContent: 'No groups yet.' }));
  for (const l of g.lanes) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'md-dg-input';
    input.value = plainLabel(l.label);
    input.setAttribute('aria-label', `Group name: ${plainLabel(l.label)}`);
    let now = input.value;
    const commit = () => {
      const v = input.value.trim();
      if (!v || v === now) return;
      now = v;
      edit((gr) => renameLane(gr, l.id, v));
    };
    fieldKeys(input, commit, commit);
    input.addEventListener('change', commit);
    const row = Object.assign(document.createElement('div'), { className: 'md-dg-lane-row' });
    row.append(input);
    if (canStyleLane(l.id)) {
      const background = Object.assign(document.createElement('select'), { className: 'md-dg-input' });
      background.setAttribute('aria-label', `Background for ${plainLabel(l.label)}`);
      background.add(new Option('From source', ''));
      for (const preset of Object.keys(LANE_BACKGROUNDS)) background.add(new Option(preset, preset));
      background.value = l.background ?? '';
      background.addEventListener('change', () => edit((gr) => setLaneBackground(gr, l.id, (background.value || undefined) as LaneBackground | undefined)));
      row.append(background);
    }
    box.append(row);
  }
  const row = document.createElement('div');
  row.className = 'md-dg-row';
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'md-dg-input md-dg-newlane';
  input.placeholder = 'New group';
  input.setAttribute('aria-label', 'New group name');
  const add = () => {
    const label = input.value.trim();
    if (label) edit((gr) => addLane(gr, label));
  };
  fieldKeys(input, add); // ⌘S saves the file; a half-typed lane name is not added
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'md-dg-btn';
  b.textContent = 'Add group';
  b.addEventListener('click', add);
  row.append(input, b);
  box.append(row);
  return box;
}
