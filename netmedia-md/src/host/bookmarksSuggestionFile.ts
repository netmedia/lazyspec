// Decode the Proposed and Reason sections of an annotation sidecar.
import type { AnnotationQuote, BookmarkAnchor, Suggestion } from '../protocol';

export function suggestionSections(body: string) {
  const section = /^(?:[ \t]*\r?\n)*## Proposed[ \t]*(?:\r?\n|$)/.exec(body);
  if (!section) throw Error('missing Proposed section');
  const content = body.slice(section[0].length).replace(/^\r?\n/, '');
  const lines = content.split('\n');
  let fence: string | undefined;
  let reason: string | undefined;
  const proposal: string[] = [];
  for (const [i, line] of lines.entries()) {
    if (!fence && /^## Reason[ \t]*\r?$/.test(line)) {
      reason = lines.slice(i + 1).join('\n').trim() || undefined;
      break;
    }
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (!fence && marker) fence = marker[1];
    else if (fence && marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
    proposal.push(line);
  }
  const raw = proposal.join('\n').replace(/(?:\r?\n)+$/, '');
  const wrapper = /^(`{3,}|~{3,})(?:md|markdown)?[ \t]*\r?\n/i.exec(raw);
  if (wrapper) {
    const close = new RegExp('(?:\\r?\\n|^)' + wrapper[1][0] + '{' + wrapper[1].length + ',}[ \\t]*$');
    const inside = raw.slice(wrapper[0].length);
    if (close.test(inside)) return { proposed: inside.replace(close, ''), reason };
  }
  return { proposed: raw, reason };
}

export function suggestionBody(proposed: string, reason?: string) {
  const fence = '`'.repeat(Math.max(3, ...[...proposed.matchAll(/`+/g)].map(match => match[0].length + 1)));
  return ['## Proposed', '', fence + 'markdown', proposed, fence,
    ...(reason ? ['', '## Reason', '', reason] : [])].join('\n');
}

export function suggestionFromFile(meta: Record<string, unknown>, target: Record<string, unknown>, body: string) {
  const quote = (target.type === 'TextQuoteSelector' ? target : target.quote) as Partial<AnnotationQuote> | undefined;
  const original = meta.original ?? quote?.exact;
  const { proposed, reason } = suggestionSections(body);
  const selector = { type: 'TextQuoteSelector', exact: quote?.exact ?? original, prefix: quote?.prefix ?? '', suffix: quote?.suffix ?? '' };
  const position = target.position as { type?: string; start?: number; end?: number } | undefined;
  const suggestion = { original, proposed, selector, author: meta.author,
    position: position?.type === 'TextPositionSelector' ? { from: position.start, to: position.end } : undefined };
  return { suggestion, reason };
}

export function suggestionTarget(suggestion: Suggestion, previous: Record<string, unknown>) {
  const { position, selector } = suggestion;
  return { ...previous, ...selector, position: position && { type: 'TextPositionSelector', start: position.from, end: position.to } };
}

export const pendingSuggestion = (anchor: BookmarkAnchor) => !!anchor.suggestion &&
  anchor.status !== 'applied' && anchor.status !== 'discarded';
