// Decode and encode the human-editable annotation sidecar format.
import * as path from 'node:path';
import { createHash } from 'node:crypto';
import { dump, load } from 'js-yaml';
import { annotationCanResolve, isBookmarkAnchor, type BookmarkAnchor } from '../protocol';
import { suggestionBody, suggestionFromFile, suggestionTarget } from './bookmarksSuggestionFile';

export const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const short = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
export const slug = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 48).replace(/^-|-$/g, '') || 'annotation';
export const hash = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 12);
const motivation = { bookmark: 'bookmarking', comment: 'commenting', todo: 'assessing', bug: 'assessing', question: 'questioning', draft: 'editing', check: 'assessing', note: 'describing', suggestion: 'editing' };
export const yaml = (value: unknown) => dump(value, { noRefs: true, lineWidth: -1 });
export type Row = { source: string; anchor?: BookmarkAnchor; filename?: string; stamp?: string; raw?: string; meta: Record<string, unknown>; dirty?: boolean };
export type SavedAnnotation = Row & Required<Pick<Row, 'anchor' | 'filename' | 'raw'>>;
export function sidecarName(row: Row, anchor: BookmarkAnchor) {
  const label = slug(anchor.name || anchor.preview || anchor.type || 'bookmark');
  const target = row.meta.anchor;
  const previous = row.meta.name || (object(target) && target.preview) || row.meta.type || 'bookmark';
  if (row.filename && (anchor.suggestion || (typeof previous === 'string' && label === slug(previous)))) return path.basename(row.filename);
  return `${label}-${hash(anchor.id)}.md`;
}
const fields = ['offset', 'fingerprint', 'preview', 'quote', 'endQuote', 'lineHint', 'position', 'element', 'targetNode', 'detached', 'unanchored'] as const;
export function readRow(raw: string, filename: string, root: string): Row {
  const match = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(raw);
  if (!match) throw Error('missing YAML frontmatter');
  const meta: unknown = load(match[1], { maxAliases: 0 });
  if (!object(meta) || (meta.v !== undefined && meta.v !== 1) || typeof meta.file !== 'string' ||
      !meta.file || /[\\\0]/.test(meta.file) || /^[a-z]:\//i.test(meta.file) || path.isAbsolute(meta.file) || meta.file.split('/').includes('..')) throw Error('invalid version or source path');
  if (meta.anchor !== undefined && !object(meta.anchor)) throw Error('invalid anchor');
  const source = path.resolve(root, meta.file);
  const relative = path.relative(root, source);
  if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep)) throw Error('source outside project');
  for (const field of ['created', 'updated']) {
    const value = meta[field];
    if (value !== undefined && !(typeof value === 'string' && /(Z|[+-]\d\d:\d\d)$/i.test(value) && Number.isFinite(Date.parse(value)))) throw Error('invalid timestamp');
  }
  for (const field of ['author', 'updatedBy']) if (meta[field] !== undefined && !short(meta[field], 512)) throw Error('invalid author');
  const target = meta.anchor ?? {};
  const type = meta.type ?? 'bookmark';
  if (type === 'suggestion') {
    const { suggestion, reason } = suggestionFromFile(meta, target, match[2]);
    const anchor = { id: meta.id ?? hash(path.basename(filename)), type, index: 0, offset: 0,
      fingerprint: { block: 0, before: null, after: null }, status: meta.status ?? 'open', name: meta.name,
      note: reason, preview: typeof suggestion.original === 'string' ? suggestion.original.replace(/\s+/g, ' ').slice(0, 80) : '',
      suggestion };
    if (!isBookmarkAnchor(anchor)) throw Error('invalid suggestion fields');
    return { filename, raw, meta, source, anchor };
  }
  const parts = match[2].trim().split(/^### Reply · (.+) · (\d{4}-\d\d-\d\dT[^\s]+)[ \t]*\r?$/gm);
  const replies: NonNullable<BookmarkAnchor['replies']> = [];
  for (let i = 1; i < parts.length; i += 3) replies.push({ author: parts[i], date: parts[i + 1], text: parts[i + 2].trim() });
  const anchor = { ...Object.fromEntries(fields.filter(k => target[k] !== undefined).map(k => [k, target[k]])),
    id: meta.id ?? hash(path.basename(filename)), index: target.block ?? 0, offset: target.offset ?? 0,
    fingerprint: target.fingerprint ?? { block: 0, before: null, after: null }, preview: target.preview ?? '',
    unanchored: target.unanchored ?? (!target.fingerprint || undefined), name: typeof meta.name === 'string' ? meta.name.trim() || undefined : meta.name,
    type, section: meta.section, status: annotationCanResolve(type) ? meta.status ?? 'open' : undefined,
    note: parts[0].trimEnd() || undefined, replies: replies.length ? replies : undefined };
  if (!isBookmarkAnchor(anchor)) throw Error('invalid annotation fields');
  return { filename, raw, meta, source, anchor };
}
export function encode(row: Row, anchor: BookmarkAnchor, root: string, author: string) {
  const type = anchor.type ?? 'bookmark';
  const date = new Date().toISOString();
  const previous = object(row.meta.anchor) ? row.meta.anchor : {};
  const target: Record<string, unknown> = anchor.suggestion ? suggestionTarget(anchor.suggestion, previous) : { ...previous, block: anchor.index };
  if (!anchor.suggestion) for (const field of fields) {
    const value = anchor[field];
    target[field] = object(value) && object(previous[field]) ? { ...previous[field], ...value } : value;
  }
  if (!anchor.suggestion) target.preview = anchor.preview.slice(0, 80);
  const meta = { ...row.meta, v: 1, id: anchor.id, file: path.relative(root, row.source).split(path.sep).join('/'), type,
    motivation: motivation[type], name: anchor.name?.trim() || undefined, section: anchor.section, anchor: target,
    original: anchor.suggestion?.original, status: annotationCanResolve(type) || type === 'suggestion' ? anchor.status ?? 'open' : undefined, created: row.meta.created ?? date,
    author: row.meta.author ?? anchor.suggestion?.author ?? author, updated: date, updatedBy: author };
  const thread = (anchor.replies ?? []).map(r => `### Reply · ${r.author} · ${r.date}\n\n${r.text}`);
  const body = anchor.suggestion ? suggestionBody(anchor.suggestion.proposed, anchor.note) : [anchor.note, ...thread].filter(Boolean).join('\n\n');
  return { meta, raw: `---\n${yaml(meta)}---\n${body ? '\n' + body + '\n' : ''}` };
}
