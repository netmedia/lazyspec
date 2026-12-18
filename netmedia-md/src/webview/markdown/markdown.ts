// Markdown ⇄ document: frontmatter split, parse/serialize through a headless editor built from the shared schema,
// per-block serialization (stable spacing + source line mapping), minimal-diff saves (untouched top-level blocks keep
// their source bytes, see SourceMap), EOL handling. toMarkdown(x) is what a save of an all-new document writes.
// Invariants the corpus asserts: idempotent, no visible word lost, frontmatter byte-exact.
import { Editor } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { extensions } from './schema';
import { setRefDefs } from './nodes/links';
import { expandEdits, pairEdits } from './nodes/edits';

export function splitFrontmatter(md: string): { frontmatter: string; body: string } {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(md);
  return m ? { frontmatter: m[0], body: md.slice(m[0].length) } : { frontmatter: '', body: md };
}

let headless: Editor | undefined;
/** A detached editor used only for its MarkdownManager. */
function manager() {
  headless ??= new Editor({ element: null, extensions: extensions(), content: { type: 'doc', content: [{ type: 'paragraph' }] } });
  return headless.markdown!;
}

export function parse(body: string): JSONContent {
  setRefDefs(body); // reference links keep their [text][label] form only for labels this document defines
  blockCache = new WeakMap();
  return fromParser(manager().parse(body));
}

/** Containers whose content must be blocks. */
const BLOCK_CONTAINERS = new Set(['doc', 'blockquote', 'listItem', 'taskItem', 'tableCell', 'tableHeader']);
const INLINE_ATOMS = new Set(['image', 'rawInline', 'text', 'hardBreak']);
/**
 * The markdown parser returns an image (or other inline atom) that stands alone on its line as a bare block-level
 * node. That is invalid for the schema and the editor may drop it, so wrap each run of stray inlines in a paragraph.
 */
function wrapStrayInlines(node: JSONContent): JSONContent {
  if (!node.content) return node;
  const kids = node.content.map(wrapStrayInlines);
  if (!BLOCK_CONTAINERS.has(node.type ?? '')) return { ...node, content: kids };
  const out: JSONContent[] = [];
  let run: JSONContent[] | undefined;
  for (const k of kids) {
    if (INLINE_ATOMS.has(k.type ?? '')) (run ??= (out.push({ type: 'paragraph', content: [] }), out[out.length - 1].content!)).push(k);
    else { run = undefined; out.push(k); }
  }
  return { ...node, content: out };
}

const fromParser = (json: JSONContent) => pairEdits(wrapStrayInlines(json));

export function serialize(doc: JSONContent): string {
  return manager().serialize(expandEdits(doc));
}

const ALERT = /^((?:>\s*)+)\\\[!([A-Za-z]+)\\\]/;
const FOOTREF = /\\\[\^([^\]\s\\]+)\\\]/g;
/** `snake\_case` → `snake_case`: an underscore between word characters can never open emphasis (CommonMark). */
const INTRAWORD_US = /([\p{L}\p{N}])\\_(?=[\p{L}\p{N}])/gu;
/** `1. \[ \] task` → `1. [ ] task`: keep GitHub's ordered task-list syntax as written. */
const ORDERED_TASK = /^(\s*\d+[.)]\s+)\\\[([ xX])\\\]/;

/** Undo the serializer's escaping of `[^1]` footnote refs and `[!NOTE]` alerts (outside code fences). */
function unescapeSpecial(md: string): string {
  let fence = '';
  return md
    .split('\n')
    .map((line) => {
      const f = /^\s*(`{3,}|~{3,})/.exec(line);
      if (f) fence = !fence ? f[1] : line.trim().startsWith(fence) ? '' : fence;
      else if (!fence)
        return outsideCodeSpans(line.replace(ALERT, '$1[!$2]').replace(ORDERED_TASK, '$1[$2]'), (t) =>
          t.replace(FOOTREF, '[^$1]').replace(INTRAWORD_US, '$1_'),
        );
      return line;
    })
    .join('\n');
}

/** Apply `fn` only to the parts of `line` outside inline `code` spans. */
function outsideCodeSpans(line: string, fn: (t: string) => string): string {
  return line.split(/(`+[^`]*`+)/).map((part, i) => (i % 2 ? part : fn(part))).join('');
}

/** Blocks whose serialized text is verbatim source: never post-process them. */
const VERBATIM = new Set(['rawBlock', 'codeBlock']);
const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

/**
 * Serialized markdown of a top-level node (trimmed, specials unescaped; before delimiter alternation, which depends on
 * neighbours). ProseMirror nodes are immutable and keep their identity while unchanged, so an edit re-serializes only
 * the blocks it touched. Output also depends on the reference definitions, so parse() starts a fresh cache.
 */
let blockCache = new WeakMap<PMNode, string>();

/** Adjacent lists of one type are one list in markdown (a blank line only makes it loose), so they serialize as one. */
function groupLists(doc: PMNode): PMNode[][] {
  const out: PMNode[][] = [];
  doc.forEach((n) => {
    const prev = out[out.length - 1];
    if (prev && LISTS.has(n.type.name) && prev[0].type === n.type && (n.type.name !== 'orderedList' || continues(prev, n))) prev.push(n);
    else out.push([n]);
  });
  return out;
}

/** An ordered list "continues" the previous one when its numbering picks up where that one stopped. */
const startOf = (n: PMNode) => Number(n.attrs.start ?? 1);
const continues = (prev: PMNode[], n: PMNode) => startOf(n) === startOf(prev[0]) + prev.reduce((c, p) => c + p.childCount, 0);

function serializeGroup(group: PMNode[], cached: boolean): string {
  const one = group.length === 1 ? group[0] : undefined;
  const hit = one && cached ? blockCache.get(one) : undefined;
  if (hit !== undefined) return hit;
  const json = one ? one.toJSON() : { ...group[0].toJSON(), content: group.flatMap((n) => n.toJSON().content ?? []) };
  const raw = serialize({ type: 'doc', content: [json] }).replace(/^\n+|\n+$/g, '');
  const md = VERBATIM.has(group[0].type.name) ? raw : group[0].type.name === 'table' ? fitDelimiterRow(unescapeSpecial(raw)) : unescapeSpecial(raw);
  if (one && cached) blockCache.set(one, md);
  return md;
}

/**
 * The table serializer writes `:` + width dashes for aligned columns, so the delimiter row is 1–2 chars wider than the
 * padded column. Drop the extra dashes so every delimiter cell is exactly the column width (`:---` minimum stays valid).
 */
function fitDelimiterRow(md: string): string {
  const lines = md.split('\n');
  if (lines.length < 2) return md;
  lines[1] = lines[1].replace(/(?<=\| )(:?)(-+)(:?)(?= \|)/g, (_m, l: string, d: string, r: string) =>
    l + '-'.repeat(Math.max(1, d.length - l.length - r.length)) + r);
  return lines.join('\n');
}

/** Adjacent ordered lists that don't continue each other alternate `.` / `)` markers, so they stay separate lists. */
function alternateDelimiters(groups: PMNode[][], blocks: string[]): string[] {
  let paren = false;
  return blocks.map((md, i) => {
    const adjacent = i > 0 && groups[i][0].type.name === 'orderedList' && groups[i - 1][0].type.name === 'orderedList';
    paren = adjacent ? !paren : false;
    return paren ? md.replace(/^(\d+)\. /gm, '$1) ') : md;
  });
}

/**
 * Serialize top-level blocks one by one, joined by one blank line (stable spacing, gives source line mapping).
 * `cached: false` serializes every block afresh (the full path the incremental one must equal).
 */
export function serializeBlocks(doc: PMNode, cached = true): string[] {
  return serializeGroups(doc, cached).blocks;
}

function serializeGroups(doc: PMNode, cached: boolean) {
  const groups = groupLists(doc);
  const pre = groups.map((g) => serializeGroup(g, cached));
  return { groups, pre, blocks: alternateDelimiters(groups, pre) };
}

/** Parsed JSON → a document node of the shared schema (what the editor holds after setContent). */
export const docFromJSON = (json: JSONContent): PMNode => {
  manager();
  return headless!.schema.nodeFromJSON(json);
};

function serializeDoc(doc: JSONContent): string {
  return composeBody(docFromJSON(doc), undefined, false).text;
}

/** Dominant line ending of a text: CRLF only when it outnumbers bare LF. */
export function detectEol(md: string): '\n' | '\r\n' {
  const crlf = (md.match(/\r\n/g) ?? []).length;
  const lf = (md.match(/\n/g) ?? []).length - crlf;
  return crlf > lf ? '\r\n' : '\n';
}

export const withEol = (text: string, eol: string) => (eol === '\n' ? text : text.replace(/\n/g, eol));

/** Body markdown (LF) → normalized body (LF). Leading blank lines are kept as-is. */
function normalizeBody(body: string): string {
  const lf = body.replace(/\r\n/g, '\n');
  const lead = /^(?:[ \t]*\n)*/.exec(lf)![0];
  return lead + serializeDoc(parse(lf));
}

/** Full document text → normalized full document text (what an editor save produces). Frontmatter stays byte-exact. */
export function toMarkdown(md: string): string {
  const { frontmatter, body } = splitFrontmatter(md);
  return frontmatter + withEol(normalizeBody(body), detectEol(md));
}

// ── Minimal-diff saves ────────────────────────────────────────────────────────────────────────────────────────────
// A save re-serializes only the top-level blocks the user changed. Every other block keeps its source bytes, and so do
// the separators between two blocks that were already neighbours (plus the leading and trailing bytes of the body).
// Rule that keeps this safe: a block is reused only when its source normalizes to exactly what the serializer would
// write in its place, so reopening the saved file yields the same document as the full path would.

/** One top-level group of the document as loaded, and where its source is in the body. */
interface Entry {
  nodes: PMNode[]; // the group's top-level nodes as loaded
  md: string; // their serialization in context (after delimiter alternation)
  from: number; // source slice [from, to) in the body, trailing blank lines excluded
  to: number;
  empties: number; // empty groups (blank-line paragraphs) between the previous entry and this one
  leadSafe: boolean; // may follow a block it didn't follow in the source (no leading indentation)
  trailSafe: boolean; // may precede a block it didn't precede (its source can't swallow what comes next)
}

/** The body text an editor document was loaded from. Built lazily: opening never pays for it. */
export interface SourceMap {
  body: string;
  doc: PMNode;
  built?: { entries: Entry[]; byFirst: Map<PMNode, number>; complete: boolean };
}

/** Remember the LF body `doc` was loaded from (call with the editor's doc right after setContent). */
export const sourceMap = (body: string, doc: PMNode): SourceMap => ({ body, doc });

const leadOf = (body: string) => /^(?:[ \t]*\n)*/.exec(body)![0];
const trimEndLines = (s: string) => s.replace(/\n[ \t\n]*$/, '');

/** Serialized non-empty groups of a source slice parsed on its own (document's reference definitions apply). */
function normalize(slice: string): string[] {
  try {
    return serializeBlocks(docFromJSON(fromParser(manager().parse(slice))), false).filter((b) => b !== '');
  } catch {
    return [];
  }
}

/** Match each loaded group, in order, to the run of top-level marked tokens it came from. Stops at the first miss. */
function* build(map: SourceMap): Generator<void, NonNullable<SourceMap['built']>> {
  const { body } = map;
  const tokens: { type: string; raw: string }[] = manager().instance.lexer(body);
  const off = [0];
  for (const t of tokens) off.push(off[off.length - 1] + t.raw.length);
  const entries: Entry[] = [];
  yield;
  const groups = groupLists(map.doc);
  const pre: string[] = [];
  for (const group of groups) {
    pre.push(serializeGroup(group, true));
    yield;
  }
  const blocks = alternateDelimiters(groups, pre);
  let complete = off[off.length - 1] === body.length;
  let t = 0;
  let empties = 0;
  for (let i = 0; complete && i < groups.length; i++) {
    yield;
    if (blocks[i] === '') { empties++; continue; }
    while (t < tokens.length && tokens[t].type === 'space') t++;
    // A task list token keeps the blank lines before it; they belong to the gap, not to the block.
    const from = off[t] + leadOf(body.slice(off[t], off[t + 1])).length;
    let found: string | undefined;
    for (let u = t; u < tokens.length && u - t < 64 && found === undefined; u++) {
      if (tokens[u].type === 'space') continue;
      const slice = trimEndLines(body.slice(from, off[u + 1]));
      const norm = slice === pre[i] ? [slice] : normalize(slice);
      if (norm.length === 1 && norm[0] === pre[i]) { found = slice; t = u + 1; }
      else if (norm.length > 1) break;
    }
    if (found === undefined) { complete = false; break; }
    const exact = found === pre[i];
    entries.push({
      nodes: groups[i], md: blocks[i], from, to: from + found.length, empties,
      leadSafe: exact || !/^[ \t]/.test(found),
      trailSafe: exact || normalize(`${found}\n\nzz`).join('\n\n') === `${pre[i]}\n\nzz`,
    });
    empties = 0;
  }
  return { entries, byFirst: new Map(entries.map((e, k) => [e.nodes[0], k])), complete };
}

const building = new WeakMap<SourceMap, ReturnType<typeof build>>();

/** Idle preparation and a synchronous save/reveal share the same cursor. */
export function prepareSourceMap(map: SourceMap, hasTime: () => boolean): boolean {
  if (map.built) return true;
  let cursor = building.get(map);
  if (!cursor) building.set(map, cursor = build(map));
  do {
    const next = cursor.next();
    if (next.done) {
      map.built = next.value;
      building.delete(map);
      return true;
    }
  } while (hasTime());
  return false;
}

const sameNodes = (a: PMNode[], b: PMNode[]) => a.length === b.length && a.every((n, x) => n === b[x] || n.eq(b[x]));

/** Reuse the spelling outside an inline edit when the changed range can be located in the original Markdown. */
function editedSpelling(raw: string, before: string, after: string): string {
  if (raw === before) return after;
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let end = before.length;
  let nextEnd = after.length;
  while (end > start && nextEnd > start && before[end - 1] === after[nextEnd - 1]) { end--; nextEnd--; }
  const offset = raw.startsWith(before.slice(0, start)) ? start
    : raw.endsWith(before.slice(end)) ? raw.length - (before.length - start) : -1;
  if (offset < 0 || !raw.startsWith(before.slice(start, end), offset)) return after;
  const candidate = raw.slice(0, offset) + after.slice(start, nextEnd) + raw.slice(offset + end - start);
  const parsed = normalize(candidate);
  return parsed.length === 1 && parsed[0] === after ? candidate : after;
}

interface ComposedBody {
  text: string;
  starts: number[];
  block?: { from: number; to: number; serialize(node: PMNode): string | undefined };
}

/**
 * Body text of `doc` (LF), plus the body offset where each top-level node starts. Without a map (or for blocks the
 * map doesn't cover) it is the full path: blocks joined by one blank line, `\n` at the end. Trailing empty paragraphs
 * (e.g. the one the editor keeps after a final table) never add blank lines.
 */
export function composeBody(doc: PMNode, map?: SourceMap, cached = true, activeIndex?: number): ComposedBody {
  const { groups, blocks } = serializeGroups(doc, cached);
  if (map && !map.built) prepareSourceMap(map, () => true);
  const built = map?.built;
  const entries = built?.entries ?? [];
  // Non-empty groups, each with the count of empty ones before it and the entry it still matches (node identity, or
  // structural equality after an undo, plus the same serialization in context).
  const items: { i: number; empties: number; k?: number }[] = [];
  let empties = 0;
  groups.forEach((g, i) => {
    if (blocks[i] === '') { empties++; return; }
    const prev = items[items.length - 1]?.k;
    const k = [built?.byFirst.get(g[0]), prev === undefined ? undefined : prev + 1, items.length].find(
      (c) => c !== undefined && entries[c] && blocks[i] === entries[c].md && sameNodes(g, entries[c].nodes),
    );
    items.push({ i, empties, k });
    empties = 0;
  });
  // Reuse source where possible; a block next to a gap that is not its original one must be safe there.
  const use = items.map((it) => it.k !== undefined);
  const original = (j: number) =>
    j > 0 && use[j - 1] && use[j] && items[j].k === items[j - 1].k! + 1 && items[j].empties === entries[items[j].k!].empties;
  for (let changed = true; changed; ) {
    changed = false;
    items.forEach((it, j) => {
      if (!use[j]) return;
      const e = entries[it.k!];
      if ((j > 0 && !original(j) && !e.leadSafe) || (j < items.length - 1 && !original(j + 1) && !e.trailSafe)) {
        use[j] = false;
        changed = true;
      }
    });
  }
  const src = map?.body ?? '';
  // A text edit can keep its own spelling and adjacent separators when the loaded blocks still line up.
  const aligned = built?.complete && items.length === entries.length && items.every((it, j) => it.k === undefined || it.k === j);
  const edited = items.map((it, j) => aligned && it.k === undefined && groups[it.i].length === 1
    && groups[it.i][0].isTextblock && entries[j].nodes.length === 1 && entries[j].nodes[0].sameMarkup(groups[it.i][0]));
  const content = items.map((it, j) => {
    const entry = entries[it.k ?? j];
    if (use[j]) return src.slice(entry.from, entry.to);
    return edited[j] ? editedSpelling(src.slice(entry.from, entry.to), entry.md, blocks[it.i]) : blocks[it.i];
  });
  const conditionalGaps = activeIndex === undefined ? undefined : new Set<number>();
  function separator(j: number): string {
    const it = items[j];
    if (original(j)) return src.slice(entries[items[j - 1].k!].to, entries[it.k!].from);
    const standard = '\n\n'.repeat(it.empties + 1);
    if (!aligned || !(edited[j - 1] || use[j - 1]) || !(edited[j] || use[j]) || it.empties !== entries[j].empties) return standard;
    const gap = src.slice(entries[j - 1].to, entries[j].from);
    if (gap === standard) return standard;
    // A compact gap can merge two paragraphs, turn a line into a setext heading, or continue a list.
    conditionalGaps?.add(j);
    const parsed = normalize(content[j - 1] + gap + content[j]);
    return parsed.length === 2 && parsed[0] === blocks[items[j - 1].i] && parsed[1] === blocks[it.i] ? gap : standard;
  }
  const out: string[] = [];
  let len = 0;
  const add = (s: string) => { out.push(s); len += s.length; };
  const starts: number[] = [];
  const startGroups = (from: number, to: number) => { for (let i = from; i < to; i++) groups[i].forEach(() => starts.push(len)); };
  let activeItem: number | undefined;
  let next = 0; // next group whose starts are not recorded yet
  items.forEach((it, j) => {
    const e = use[j] ? entries[it.k!] : undefined;
    if (j === 0) add(e && it.k === 0 && it.empties === e.empties ? src.slice(0, e.from) : leadOf(src) + '\n\n'.repeat(it.empties));
    else add(separator(j));
    startGroups(next, it.i + 1);
    if (activeIndex === starts.length - 1 && groups[it.i].length === 1) activeItem = j;
    next = it.i + 1;
    add(content[j]);
  });
  const last = items.length - 1;
  if (last < 0) add(leadOf(src));
  else if ((use[last] && built!.complete && items[last].k === entries.length - 1) || edited[last]) add(src.slice(entries[entries.length - 1].to));
  else add('\n');
  startGroups(next, groups.length);
  const result: ComposedBody = { text: out.join(''), starts };
  if (activeIndex === undefined || activeItem === undefined) return result;
  const j = activeItem;
  const originalNode = doc.child(activeIndex);
  // Further typing in the same changed textblock leaves every other group's source match and gap intact.
  // Empty blocks, a recovered source match (undo) or a gap whose spelling depends on its neighbours need a full pass.
  if (!originalNode.isTextblock || items[j].k !== undefined || conditionalGaps?.has(j) || conditionalGaps?.has(j + 1)) return result;
  const previous = items[j - 1]?.k;
  const adjacent = previous === undefined ? undefined : entries[previous + 1];
  const entry = entries[j];
  const raw = edited[j] ? src.slice(entry.from, entry.to) : undefined;
  result.block = {
    from: starts[activeIndex], to: starts[activeIndex] + content[j].length,
    serialize(node) {
      if (!originalNode.sameMarkup(node) || built?.byFirst.has(node)) return undefined;
      const md = serializeGroup([node], true);
      if (!md || md === entry?.md || md === adjacent?.md) return undefined;
      return raw === undefined ? md : editedSpelling(raw, entry.md, md);
    },
  };
  return result;
}
