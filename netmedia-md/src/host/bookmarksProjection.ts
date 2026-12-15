// Use the editor's Markdown and annotation projection on demand for imports and reports.
import { setImmediate } from 'node:timers/promises';
import { MAX_BYTES, type BookmarkAnchor } from '../protocol';
import type { TodoMark } from './bookmarksTodoFormat';
import { locateSuggestion } from './bookmarksSuggestionRange';
import { annotationAt, indexBlocks, relocateAnnotation } from '../webview/bookmarks/anchors';
import { docFromJSON, parse, prepareSourceMap, sourceMap, splitFrontmatter } from '../webview/markdown/markdown';
import { sourceMapping } from '../webview/markdown/sourceMapping';
export { sameAnchor } from '../webview/bookmarks/anchors';

async function finish<T>(work: Generator<void, T>): Promise<T> {
  let deadline = performance.now() + 4;
  for (let result = work.next(); ; result = work.next()) {
    if (result.done) return result.value;
    if (performance.now() >= deadline) {
      await setImmediate();
      deadline = performance.now() + 4;
    }
  }
}

function closestQuote(source: string, quote: string, hint: number | undefined, first: number) {
  if (hint === undefined) {
    const only = source.indexOf(quote, first);
    return only >= 0 && source.indexOf(quote, only + 1) < 0 ? only : undefined;
  }
  const left = source.lastIndexOf(quote, hint);
  const right = source.indexOf(quote, Math.max(hint, first));
  if (left < first) return right >= 0 ? right : undefined;
  if (right < 0 || left === right) return left;
  const before = hint - left, after = right - hint;
  return before < after ? left : after < before ? right : undefined;
}

export function todoAnchor(id: string, mark: TodoMark): BookmarkAnchor {
  const exact = mark.quote.slice(0, 160).replace(/[\uD800-\uDBFF]$/, '');
  return { id, type: mark.kind, note: mark.note || undefined, lineHint: mark.line, status: mark.resolved ? 'resolved' : 'open',
    index: 0, offset: 0, preview: exact.slice(0, 80), fingerprint: { block: 0, before: null, after: null }, detached: true,
    ...(exact && { quote: { type: 'TextQuoteSelector', exact, prefix: '', suffix: '' } }) };
}

export async function annotationProjection(source: string) {
  const { frontmatter, body } = splitFrontmatter(source);
  const normalized = body.replace(/\r\n?/g, '\n');
  const doc = docFromJSON(parse(normalized));
  const map = sourceMap(normalized, doc);
  const index = await finish(indexBlocks(doc));
  const relocate = (anchor: BookmarkAnchor) => finish(relocateAnnotation(anchor, index));
  const lineStarts = [0];
  const lf = (frontmatter + body).replace(/\r\n?/g, '\n');
  for (let at = lf.indexOf('\n'); at >= 0; at = lf.indexOf('\n', at + 1)) lineStarts.push(at + 1);
  const prefix = frontmatter.replace(/\r\n?/g, '\n').length;
  let mapping: ReturnType<typeof sourceMapping> | undefined;
  let groups: NonNullable<typeof map.built>['entries'] = [];

  function prepareMapping() {
    if (mapping) return mapping;
    // The Markdown manager holds reference definitions for its most recent parse.
    // Build the source map synchronously immediately after parsing this source.
    parse(normalized);
    prepareSourceMap(map, () => true);
    groups = map.built?.entries ?? [];
    const starts = new Map(groups.flatMap(group => group.nodes.map(node => [node, group.from] as const)));
    mapping = sourceMapping(doc, normalized, index.blocks.map(block => starts.get(block.node)), 0, false);
    return mapping;
  }

  return {
    relocate,
    importMark(id: string, mark: TodoMark): BookmarkAnchor {
      const anchor = todoAnchor(id, mark);
      const hint = mark.line === undefined ? undefined : lineStarts[mark.line - 1];
      const from = mark.quote ? closestQuote(lf, mark.quote, hint, prefix) : hint;
      if (from === undefined || from < prefix || from >= lf.length) return anchor;
      const mapper = prepareMapping();
      const visual = mark.quote && mapper.visualRange(from - prefix, from - prefix + mark.quote.length);
      const group = !visual && groups.find(({ from: start, to }) => start <= from - prefix && from - prefix < to);
      const block = group && index.blocks.find(({ node }) => group.nodes[0] === node);
      const located = visual ? annotationAt(index, id, visual.from, visual.to)
        : block ? annotationAt(index, id, block.pos, block.pos, true) : undefined;
      // Preserve the original selector when the target is missing or cannot be represented.
      if (!located) return anchor;
      return { ...anchor, ...located, quote: located.quote, detached: undefined };
    },
    async attached(anchor: BookmarkAnchor): Promise<boolean> {
      if (anchor.suggestion) return !!locateSuggestion(source, anchor.suggestion);
      return !!await relocate(anchor);
    },
  };
}

export async function annotationAnchorStates(source: string, anchors: readonly BookmarkAnchor[]): Promise<boolean[]> {
  if (source.length > MAX_BYTES) return anchors.map(() => false);
  const projection = await annotationProjection(source);
  const states: boolean[] = [];
  for (const anchor of anchors) states.push(await projection.attached(anchor));
  return states;
}
