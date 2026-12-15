// Decode the compact checklists and historical per-mark Markdown from Netmedia TODO.
export const TODO_KINDS = ['todo', 'bug', 'question'] as const;
export type TodoKind = typeof TODO_KINDS[number];
export interface TodoMark {
  readonly kind: TodoKind;
  readonly file: string;
  readonly note: string;
  readonly quote: string;
  readonly line?: number;
  readonly resolved: boolean;
}

export const TODO_LEGACY_FILE = /^(todo|bug|question)-[a-z0-9-]+\.md$/i;
const checkbox = /^\s*[-*+] \[([ xX])\]\s+(\d+|\?)(?:\s+[—–-](?:\s+(.*))?)?$/;
const quoted = /(?:^· | · )"([\s\S]*)"$/;
const lineHint = (value: unknown) =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : undefined;
const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const shortQuote = (value: string) => {
  const first = value.split(/\r\n|\r|\n/).find(part => part.trim());
  return [...first?.trim() ?? ''].slice(0, 40).join('').trimEnd();
};

export function parseTodoChecklist(kind: TodoKind, text: string): TodoMark[] {
  const marks: TodoMark[] = [];
  let file = '';
  for (const row of text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/)) {
    const heading = /^##\s+(.+?)\s*$/.exec(row);
    if (heading) file = heading[1].replace(/^`(.*)`$/, '$1');
    else if (/^#\s/.test(row)) file = '';
    if (!file) continue;
    const match = checkbox.exec(row.trimEnd());
    if (!match) continue;
    const body = (match[3] ?? '').replace(/(?:^|\s+)\(not found\)$/, '').trim();
    // The writer uses the middle dot even when the note itself is empty.
    const quote = quoted.exec(body);
    marks.push({ kind, file, note: (quote ? body.slice(0, quote.index) : body).trim(),
      quote: quote?.[1] ?? '', line: lineHint(Number(match[2])), resolved: match[1] !== ' ' });
  }
  return marks;
}

export function parseTodoLegacy(filename: string, text: string): TodoMark | undefined {
  const content = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const header = /^---\n([^\n]+)\n---\n\n[^\n]+\n\n[^\n]+\n\n## Note\n\n/.exec(content);
  if (!header) return;
  let meta: unknown;
  try { meta = JSON.parse(header[1]); }
  catch { return; }
  if (!record(meta) || typeof meta.file !== 'string' || typeof meta.id !== 'string' ||
      typeof meta.resolved !== 'boolean' || !record(meta.anchor) || typeof meta.anchor.text !== 'string') return;
  const kind = TODO_KINDS.find(candidate => candidate === meta.kind);
  if (!kind || filename.toLowerCase() !== (kind + '-' + meta.id + '.md').toLowerCase()) return;
  const selected = meta.anchor.text.replace(/\r\n/g, '\n');
  const body = content.slice(header[0].length).trimEnd();
  const footer = /\n\n## Selected text\n\n(`{3,})\n([\s\S]*)\n\1$/.exec(body);
  if (!footer || footer[2] !== selected || !selected.trim()) return;
  const line = record(meta.origin) ? lineHint(meta.origin.line) : undefined;
  return { kind, file: meta.file, resolved: meta.resolved, note: body.slice(0, footer.index).trim(),
    quote: shortQuote(selected), line };
}
