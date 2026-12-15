// Markdown report rendering and project-wide QuickPick items for annotations.
import type { Uri } from 'vscode';
import type { BookmarkAnchor } from '../protocol';

export interface AnnotationFile { uri: Uri; anchors: readonly BookmarkAnchor[]; sourceStatus?: 'file missing' | 'file unavailable' }
export const ANNOTATION_LINK_ROUTE = '/annotation';
export const annotationQuote = (anchor: BookmarkAnchor): string =>
  anchor.suggestion?.original ?? [anchor.quote?.exact, anchor.endQuote?.exact].filter(Boolean).join(' … ');

const singleLine = (text: string) => text.replace(/\s+/gu, ' ').trim();
const plain = (text: string) => singleLine(text).replace(/[\\`*_{}\[\]<>#!|&~]/g, '\\$&');
function literal(text: string) {
  const clean = text.replace(/\r\n?/g, '\n');
  const fence = '`'.repeat([...clean.matchAll(/`+/g)].reduce((length, match) => Math.max(length, match[0].length + 1), 3));
  return fence + '\n' + clean + '\n' + fence;
}

export function annotationSearchItems(files: readonly AnnotationFile[], labelFor: (uri: Uri) => string) {
  return files.flatMap(({ uri, anchors, sourceStatus }) => anchors.map(anchor => ({
    uri, id: anchor.id, label: anchor.name || singleLine(anchor.note ?? '') || singleLine(annotationQuote(anchor)) || anchor.preview || 'Untitled annotation',
    description: [labelFor(uri), anchor.type ?? 'bookmark', anchor.status ?? 'open', sourceStatus].filter(Boolean).join(' · '),
    detail: [anchor.name, anchor.note, annotationQuote(anchor) || anchor.preview].filter(Boolean).map(value => singleLine(value ?? '')).join(' · '),
  }))).sort((a, b) => a.description.localeCompare(b.description) || a.label.localeCompare(b.label));
}

export async function renderAnnotationReport(files: readonly AnnotationFile[], labelFor: (uri: Uri) => string,
    states: (file: AnnotationFile) => Promise<boolean[]>, linkFor: (uri: Uri, id: string) => string): Promise<string> {
  const sections = ['# Annotation Report'];
  for (const file of [...files].sort((a, b) => labelFor(a.uri).localeCompare(labelFor(b.uri)))) {
    if (!file.anchors.length) continue;
    const attached = file.sourceStatus ? [] : await states(file);
    sections.push('## ' + plain(labelFor(file.uri)) + (file.sourceStatus ? ' · ' + file.sourceStatus : ''));
    const anchors = file.anchors.map((anchor, index) => ({ anchor, attached: attached[index] }))
      .sort((a, b) => a.anchor.index - b.anchor.index || a.anchor.offset - b.anchor.offset || a.anchor.id.localeCompare(b.anchor.id));
    for (const { anchor, attached } of anchors) {
      const type = anchor.type ?? 'bookmark';
      sections.push('### ' + plain(anchor.name || anchor.preview || type),
        '**Type** ' + type + ' · **Status** ' + (anchor.status ?? 'open') + ' · **Anchor** ' + (file.sourceStatus ?? (attached ? 'attached' : 'detached')));
      if (!file.sourceStatus) sections.push('[Jump to annotation](<' + linkFor(file.uri, anchor.id) + '>)');
      if (anchor.lineHint !== undefined) sections.push('**Imported line hint** ' + anchor.lineHint);
      const quote = annotationQuote(anchor) || anchor.preview;
      sections.push('**Note**\n\n' + (anchor.note ? literal(anchor.note) : '—'),
        '**Quoted anchor**\n\n' + (quote ? literal(quote) : '—'));
    }
  }
  if (sections.length === 1) sections.push('No annotations found.');
  return sections.join('\n\n') + '\n';
}
