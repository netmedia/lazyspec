// Owns the catalog of the 53 Mermaid 12.3 flowchart shapes: short name, aliases (from Mermaid's shape registry), drawing family,
// business use, classic delimiters, the palette of everyday symbols and their tiny static icons. Pure data, no DOM.

import type { FamilyKey } from './families';

export interface ShapeDef {
  /** Mermaid short name, the canonical spelling. */
  key: string;
  name: string;
  family: FamilyKey;
  aliases: readonly string[];
  use: string;
  /** Drawn without a label (markers and junctions). */
  unlabelled?: boolean;
  /** Classic delimiters, for shapes writable as `id[text]`. */
  classic?: readonly [open: string, close: string];
}

// key, name, family, aliases (comma separated), use, classic open/close
type Row = [string, string, FamilyKey, string, string, string?, string?];
const ROWS: Row[] = [
  ['stadium', 'Terminal point', 'event', 'terminal, pill', 'Start or end of the whole process', '([', '])'],
  ['rounded', 'Event', 'event', 'event', 'Something happens: order received', '(', ')'],
  ['circle', 'Start', 'event', 'circ', 'Start event, connector', '((', '))'],
  ['sm-circ', 'Start (small)', 'event', 'start, small-circle', 'Compact start marker'],
  ['fr-circ', 'Stop', 'event', 'stop, framed-circle', 'Process stops here'],
  ['dbl-circ', 'Stop (double)', 'event', 'double-circle', 'Final end state', '(((', ')))'],
  ['bang', 'Bang', 'event', '', 'Incident, alarm, exception'],
  ['rect', 'Process', 'process', 'proc, process, rectangle', 'One step of work', '[', ']'],
  ['fr-rect', 'Subprocess', 'process', 'subprocess, subproc, framed-rectangle, subroutine', 'Defined in another diagram', '[[', ']]'],
  ['st-rect', 'Multi-process', 'process', 'procs, processes, stacked-rectangle', 'Same step run many times'],
  ['lin-rect', 'Lined process', 'process', 'lined-rectangle, lined-process, lin-proc, shaded-process', 'Step with a variant or emphasis'],
  ['div-rect', 'Divided process', 'process', 'div-proc, divided-rectangle, divided-process', 'Step with a header, e.g. owner'],
  ['tag-rect', 'Tagged process', 'process', 'tagged-rectangle, tag-proc, tagged-process', 'Step with a reference or ticket'],
  ['odd', 'Odd', 'process', '', 'Flag or asymmetric step', '>', ']'],
  ['diam', 'Decision', 'decision', 'decision, diamond, question', 'Yes / No or multi-way choice', '{', '}'],
  ['hex', 'Prepare conditional', 'decision', 'hexagon, prepare', 'Set-up that decides the next path', '{{', '}}'],
  ['trap-t', 'Manual operation', 'human', 'manual, trapezoid-top, inv-trapezoid', 'Done by hand, no system', '[\\', '/]'],
  ['sl-rect', 'Manual input', 'human', 'manual-input, sloped-rectangle', 'Someone types or fills a form'],
  ['flip-tri', 'Manual file', 'human', 'manual-file, flipped-triangle', 'Filed by hand: cabinet, binder'],
  ['person', 'Person', 'human', '', 'Actor or role'],
  ['lean-r', 'Data input/output', 'io', 'lean-right, in-out', 'Data enters or leaves', '[/', '/]'],
  ['lean-l', 'Data output/input', 'io', 'lean-left, out-in', 'Reverse direction of data', '[\\', '\\]'],
  ['curv-trap', 'Display', 'io', 'curved-trapezoid, display', 'Shown on a screen'],
  ['console', 'Console', 'io', '', 'Terminal, operator screen'],
  ['browser', 'Browser', 'io', '', 'Web page or portal'],
  ['flag', 'Paper tape', 'io', 'paper-tape', 'Log, feed, punched data'],
  ['doc', 'Document', 'document', 'document', 'Invoice, contract, report'],
  ['docs', 'Multi-document', 'document', 'documents, st-doc, stacked-document', 'Copies or a batch of documents'],
  ['lin-doc', 'Lined document', 'document', 'lined-document', 'Form or ruled document'],
  ['tag-doc', 'Tagged document', 'document', 'tagged-document', 'Document with a reference'],
  ['folder', 'Folder', 'document', 'directory', 'Folder, case file'],
  ['cyl', 'Database', 'storage', 'db, database, cylinder', 'System of record: ERP, CRM', '[(', ')]'],
  ['datastore', 'Data store', 'storage', 'data-store', 'Any place data is kept'],
  ['h-cyl', 'Direct access storage', 'storage', 'das, horizontal-cylinder', 'Fast lookup store'],
  ['lin-cyl', 'Disk storage', 'storage', 'disk, lined-cylinder', 'Disk or file share'],
  ['win-pane', 'Internal storage', 'storage', 'internal-storage, window-pane', 'Memory, cache'],
  ['bow-rect', 'Stored data', 'storage', 'stored-data, bow-tie-rectangle', 'Generic stored data'],
  ['bucket', 'Bucket', 'storage', '', 'Object storage, blob container'],
  ['cloud', 'Cloud', 'storage', '', 'External or cloud service'],
  ['delay', 'Delay', 'control', 'half-rounded-rectangle', 'Wait: approval, delivery, date'],
  ['hourglass', 'Collate', 'control', 'collate', 'Gather and sort before going on'],
  ['fork', 'Fork / Join', 'control', 'join', 'Parallel paths split or merge'],
  ['f-circ', 'Junction', 'control', 'junction, filled-circle', 'Paths meet'],
  ['cross-circ', 'Summary', 'control', 'summary, crossed-circle', 'Combine several inputs'],
  ['notch-pent', 'Loop limit', 'control', 'loop-limit, notched-pentagon', 'Repeat until a condition'],
  ['tri', 'Extract', 'control', 'extract, triangle', 'Take a subset out'],
  ['trap-b', 'Priority action', 'control', 'priority, trapezoid-bottom, trapezoid', 'Must happen first', '[/', '\\]'],
  ['bolt', 'Communication link', 'control', 'com-link, lightning-bolt', 'Message, call, integration'],
  ['text', 'Text block', 'note', '', 'Free text on the canvas'],
  ['notch-rect', 'Card', 'note', 'card, notched-rectangle', 'Reference card, sticky note'],
  ['brace', 'Comment', 'note', 'comment, brace-l', 'Note on the left'],
  ['brace-r', 'Comment right', 'note', '', 'Note on the right'],
  ['braces', 'Comment both sides', 'note', '', 'Note around a step'],
];

const UNLABELLED = new Set(['sm-circ', 'fr-circ', 'f-circ', 'fork', 'cross-circ']);

export const SHAPES: readonly ShapeDef[] = ROWS.map(([key, name, family, aliases, use, open, close]) => ({
  key,
  name,
  family,
  aliases: aliases ? aliases.split(',').map((a) => a.trim()) : [],
  use,
  ...(UNLABELLED.has(key) ? { unlabelled: true } : {}),
  ...(open !== undefined && close !== undefined ? { classic: [open, close] as const } : {}),
}));

const BY_NAME = new Map<string, ShapeDef>();
for (const s of SHAPES) {
  BY_NAME.set(s.key, s);
  for (const a of s.aliases) BY_NAME.set(a, s);
}

/** Resolve a short name or alias (case-insensitive) to its shape. */
export function resolveShape(nameOrAlias: string): ShapeDef | undefined {
  return BY_NAME.get(nameOrAlias.trim().toLowerCase());
}

/** A decision (`diam` or any of its aliases): its links are branches (Yes / No). */
export const isDecision = (shape: string): boolean => resolveShape(shape)?.key === 'diam';

/** The everyday symbols of the editor toolbar, in order, with their short toolbar names. */
export const TOOLBAR: readonly (readonly [key: string, name: string])[] = [
  ['stadium', 'Start / End'], ['rect', 'Process'], ['diam', 'Decision'], ['fr-rect', 'Subprocess'], ['trap-t', 'Manual step'],
  ['delay', 'Wait'], ['lean-r', 'Data I/O'], ['doc', 'Document'], ['cyl', 'Database'],
];

/** The mini menu of a quick-add handle (then "More shapes…"). */
export const QUICK_KEYS: readonly string[] = ['rect', 'diam', 'stadium', 'doc', 'cyl'];

/** Short display name: the toolbar name when the shape has one, else the business name. */
export const shortName = (key: string): string => TOOLBAR.find(([k]) => k === key)?.[1] ?? resolveShape(key)?.name ?? key;

// Static markup from code (never document content): 28x18 viewBox, stroke currentColor, no fill; one icon per shape.
const ICON_BODY: Record<string, string> = {
  'stadium': '<rect x="2" y="4" width="24" height="10" rx="5"/>',
  'rounded': '<rect x="3" y="3" width="22" height="12" rx="4"/>',
  'circle': '<circle cx="14" cy="9" r="7"/>',
  'sm-circ': '<circle cx="14" cy="9" r="4"/>',
  'fr-circ': '<circle cx="14" cy="9" r="7"/><circle cx="14" cy="9" r="4"/>',
  'dbl-circ': '<circle cx="14" cy="9" r="7.5"/><circle cx="14" cy="9" r="5.5"/>',
  'bang': '<path d="M14 1 17 6 23 4 20 9 25 13 18 13 16 17 13 13 6 15 9 10 3 6 10 6Z"/>',
  'rect': '<rect x="3" y="3" width="22" height="12"/>',
  'fr-rect': '<rect x="3" y="3" width="22" height="12"/><path d="M7 3v12M21 3v12"/>',
  'st-rect': '<rect x="3" y="5" width="20" height="11"/><path d="M6 5V2H25V13H23"/>',
  'lin-rect': '<rect x="3" y="3" width="22" height="12"/><path d="M7 3v12"/>',
  'div-rect': '<rect x="3" y="3" width="22" height="12"/><path d="M3 7H25"/>',
  'tag-rect': '<rect x="3" y="3" width="22" height="12"/><path d="M19 15 25 9V15Z"/>',
  'odd': '<path d="M2 3H26V15H2L7 9Z"/>',
  'diam': '<path d="M14 2 26 9 14 16 2 9Z"/>',
  'hex': '<path d="M7 3H21L26 9 21 15H7L2 9Z"/>',
  'trap-t': '<path d="M2 3H26L22 15H6Z"/>',
  'sl-rect': '<path d="M2 6 26 3V15H2Z"/>',
  'flip-tri': '<path d="M4 3H24L14 16Z"/>',
  'person': '<circle cx="14" cy="5" r="3"/><path d="M8 16C8 11 20 11 20 16"/>',
  'lean-r': '<path d="M8 3H26L20 15H2Z"/>',
  'lean-l': '<path d="M2 3H20L26 15H8Z"/>',
  'curv-trap': '<path d="M2 9 7 3H20A6 6 0 0 1 20 15H7Z"/>',
  'console': '<rect x="3" y="3" width="22" height="12" rx="1"/><path d="M7 7 10 9 7 11M12 11H16"/>',
  'browser': '<rect x="3" y="3" width="22" height="12" rx="1"/><path d="M3 6H25"/>',
  'flag': '<path d="M3 4C8 1 12 7 17 4S25 4 25 4V14C20 17 16 11 11 14S3 14 3 14Z"/>',
  'doc': '<path d="M3 3H25V14C20 11 17 17 14 14S6 11 3 14Z"/>',
  'docs': '<path d="M7 3V1H27V12M3 5H23V15C18 12 15 18 13 15S7 13 3 15Z"/>',
  'lin-doc': '<path d="M3 3H25V14C20 11 17 17 14 14S6 11 3 14Z"/><path d="M7 3V13"/>',
  'tag-doc': '<path d="M3 3H25V14C20 11 17 17 14 14S6 11 3 14Z"/><path d="M19 3 25 8"/>',
  'folder': '<path d="M3 15V3H10L12 5H25V15Z"/>',
  'cyl': '<path d="M5 4V14A9 3 0 0 0 23 14V4"/><ellipse cx="14" cy="4" rx="9" ry="3"/>',
  'datastore': '<path d="M3 3H25M3 15H25"/><path d="M3 3V15"/>',
  'h-cyl': '<path d="M6 3H22M6 15H22"/><ellipse cx="6" cy="9" rx="3" ry="6"/><path d="M22 3A3 6 0 0 1 22 15"/>',
  'lin-cyl': '<path d="M5 4V14A9 3 0 0 0 23 14V4"/><ellipse cx="14" cy="4" rx="9" ry="3"/><path d="M5 7A9 3 0 0 0 23 7"/>',
  'win-pane': '<rect x="3" y="3" width="22" height="12"/><path d="M7 3V15M3 7H25"/>',
  'bow-rect': '<path d="M6 3H25A3 6 0 0 0 25 15H6A3 6 0 0 1 6 3Z"/>',
  'bucket': '<path d="M4 3H24L21 15H7Z"/><path d="M4 3A10 2 0 0 0 24 3"/>',
  'cloud': '<path d="M8 15A4 4 0 0 1 8 7 6 6 0 0 1 19 6 4.5 4.5 0 0 1 21 15Z"/>',
  'delay': '<path d="M3 3H14A6 6 0 0 1 14 15H3Z"/>',
  'hourglass': '<path d="M7 2H21L7 16H21Z"/>',
  'fork': '<rect x="3" y="7" width="22" height="4"/>',
  'f-circ': '<circle cx="14" cy="9" r="4" fill="currentColor"/>',
  'cross-circ': '<circle cx="14" cy="9" r="7"/><path d="M9 4 19 14M19 4 9 14"/>',
  'notch-pent': '<path d="M7 3H21L25 7V15H3V7Z"/>',
  'tri': '<path d="M14 2 25 16H3Z"/>',
  'trap-b': '<path d="M6 3H22L26 15H2Z"/>',
  'bolt': '<path d="M16 1 7 10H13L11 17 21 7H15Z"/>',
  'text': '<path d="M6 5H22M14 5V14" /><path d="M3 2V16M25 2V16" stroke-dasharray="2 2"/>',
  'notch-rect': '<path d="M8 3H25V15H3V8Z"/>',
  'brace': '<path d="M12 2Q8 2 8 5V7Q8 9 4 9Q8 9 8 11V13Q8 16 12 16"/>',
  'brace-r': '<path d="M8 2Q12 2 12 5V7Q12 9 16 9Q12 9 12 11V13Q12 16 8 16"/>',
  'braces': '<path d="M8 2Q5 2 5 5V7Q5 9 2 9Q5 9 5 11V13Q5 16 8 16M20 2Q23 2 23 5V7Q23 9 26 9Q23 9 23 11V13Q23 16 20 16"/>',
};

/** True when the shape has its own drawn icon. */
export const hasIcon = (key: string): boolean => key in ICON_BODY;

/** Tiny inline SVG (with the SVG namespace, so DOMParser 'image/svg+xml' builds SVG elements); a rectangle for other keys. */
export function icon(key: string): string {
  const body = ICON_BODY[key] ?? ICON_BODY.rect;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 18" width="28" height="18" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">${body}</svg>`;
}
