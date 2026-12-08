// Owns readable Mermaid id generation: snake_case from a label, unique against taken ids, never a Mermaid reserved word.
// Pure, no DOM.

const RESERVED = new Set([
  'end', 'subgraph', 'graph', 'flowchart', 'style', 'class', 'classdef', 'click', 'linkstyle', 'direction', 'default', 'call', 'href', 'o', 'x',
]);
const MAX_LEN = 24;

function slugify(label: string): string {
  const s = label
    .replace(/đ/g, 'dj')
    .replace(/Đ/g, 'Dj')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (s.length <= MAX_LEN) return s;
  const cut = s.slice(0, MAX_LEN + 1);
  const at = cut.lastIndexOf('_');
  return (at > 0 ? cut.slice(0, at) : cut.slice(0, MAX_LEN)).replace(/_+$/g, '');
}

/** A unique, readable Mermaid id for `label`; `taken` holds every node and lane id already in the graph. */
export function makeId(label: string, taken: ReadonlySet<string>): string {
  let base = slugify(label);
  if (base === '') base = 'step';
  else if (!/^[a-z]/.test(base)) base = `n_${base}`;
  const free = (id: string) => !taken.has(id) && !RESERVED.has(id);
  if (free(base)) return base;
  for (let n = 2; ; n++) {
    const id = `${base}_${n}`;
    if (free(id)) return id;
  }
}
