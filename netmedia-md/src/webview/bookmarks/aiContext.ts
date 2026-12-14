// Select and format annotation context for the explicit AI clipboard commands.
import { annotationCanResolve, type BookmarkAnchor } from '../../protocol';
import { annotationRange, type BlockIndex } from './anchors';
import type { AnnotationTarget } from './navigation';
import type { SuggestionSource } from './suggestionSource';

export interface CopyRange { from: number; to: number }
export interface AiAnnotation {
  anchor: BookmarkAnchor;
  range: CopyRange;
  line: number;
  author?: string;
  created?: string;
}
interface NoteLine { line: number; markdown: string }

const singleLine = (text: string) => text.replace(/\s+/gu, ' ').trim();
const date = (value: string | undefined) => /^\d{4}-\d{2}-\d{2}/.exec(value ?? '')?.[0];
const limit = (text: string, length: number) => text.length > length
  ? text.slice(0, length - 1).replace(/[\uD800-\uDBFF]$/u, '').trimEnd() + '…' : text;
const indent = (value: string) => value.split(/\r?\n/).map(line => '  ' + line).join('\n');

export function intersects(anchor: CopyRange, selection: CopyRange): boolean {
  return anchor.from < anchor.to && selection.from < selection.to &&
    anchor.from < selection.to && selection.from < anchor.to;
}

export function selectedAnnotations(anchors: Iterable<BookmarkAnchor>, selection: readonly CopyRange[],
    resolve: (anchor: BookmarkAnchor) => CopyRange | undefined) {
  const found: { anchor: BookmarkAnchor; range: CopyRange }[] = [];
  for (const anchor of anchors) {
    if (anchor.unanchored) continue;
    const range = resolve(anchor);
    if (range && selection.some(span => intersects(range, span))) found.push({ anchor, range });
  }
  return found;
}

export function annotationNote({ anchor, line, author, created }: AiAnnotation): NoteLine {
  const type = anchor.type ?? 'bookmark';
  if (anchor.suggestion) {
    const { original, proposed, stale } = anchor.suggestion;
    const brief = (text: string) => limit(singleLine(text), 100);
    const by = anchor.suggestion.author ? ' · ' + singleLine(anchor.suggestion.author) : '';
    return { line, markdown: `- [suggestion] "${brief(original)}" → "${brief(proposed)}" (L${line})${by}${stale ? ' · Stale' : ''}` };
  }
  const name = singleLine(anchor.name ?? '') || 'Untitled';
  const quote = limit(singleLine(anchor.quote?.exact || anchor.preview || anchor.element?.kind || ''), 80);
  const metadata = [author && singleLine(author), date(created)].filter(Boolean);
  if (annotationCanResolve(type)) metadata.push(anchor.status ?? 'open');
  const title = `- [${type}] ${name} — "${quote}" (L${line})`;
  const body = limit(anchor.note?.trim() ?? '', 500);
  const reply = type === 'comment' ? anchor.replies?.at(-1) : undefined;
  const attribution = reply && [singleLine(reply.author), date(reply.date)].filter(Boolean).join(' · ');
  const latest = reply && `Latest reply${attribution ? ` (${attribution})` : ''}: ${limit(reply.text.trim(), 500)}`;
  return { line, markdown: [title + (metadata.length ? ' · ' + metadata.join(' · ') : ''),
    body && indent(body), latest && indent(latest)].filter(Boolean).join('\n') };
}

export function appendAiNotes(base: string, notes: readonly NoteLine[]): string {
  if (!notes.length) return base;
  return base + '\n\nNotes on this section (netmedia.md):\n' +
    [...notes].sort((a, b) => a.line - b.line).map(note => note.markdown).join('\n');
}

export function copyWithNotes(mapping: SuggestionSource, index: BlockIndex, target: AnnotationTarget,
    anchors: Iterable<BookmarkAnchor>) {
  const selection = mapping.selection(target);
  if (!selection) return;
  const { source } = mapping;
  const line = (offset: number) => source.slice(0, offset).split('\n').length;
  const notes = selectedAnnotations(anchors, [selection], anchor => {
    if (anchor.suggestion) return anchor.suggestion.current;
    const range = annotationRange(anchor, index);
    return range && mapping.selection(range);
  }).map(item => annotationNote({ ...item, line: line(item.range.from) }));
  return appendAiNotes(source.slice(selection.from, selection.to), notes);
}
