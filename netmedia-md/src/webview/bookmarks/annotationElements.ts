// Identify image, diagram, code, callout and table targets independently of their editor positions.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { BookmarkAnchor } from '../../protocol';
import type { Block, BlockIndex } from './anchors';

type ElementTarget = NonNullable<BookmarkAnchor['element']>;
const keys = new WeakMap<PMNode, string>();

/** Called while building the idle index. A large fence or embedded data URI can span many frames. */
export function* prepareElementKey(node: PMNode): Generator<void> {
  if (keys.has(node)) return;
  let hash = 2166136261;
  function* append(value: string) {
    for (let start = 0; start < value.length; start += 2048) {
      const end = Math.min(start + 2048, value.length);
      for (let i = start; i < end; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
      if (value.length > 2048) yield;
    }
  }
  if (node.type.name === 'image') {
    const src = String(node.attrs.src ?? '');
    if (src.length <= 4096 && !/^data:/i.test(src)) { keys.set(node, src); return; }
    yield* append(src);
    keys.set(node, 'src-hash:' + (hash >>> 0).toString(16));
  } else if (node.type.name === 'codeBlock') {
    for (let i = 0; i < node.childCount; i++) yield* append(node.child(i).text ?? '');
    keys.set(node, (hash >>> 0).toString(16));
  }
}

function tableKey(table: PMNode) {
  const cached = keys.get(table);
  if (cached !== undefined) return cached;
  const header = table.firstChild;
  // Limit traversal even when an imported header contains many cells or one exceptionally large cell.
  const key = header ? header.textBetween(0, Math.min(256, header.content.size), ' | ').slice(0, 80) : '';
  keys.set(table, key);
  return key;
}

type ElementHit = { element: ElementTarget; from: number; to: number };

function identify(doc: PMNode, node: PMNode, from: number, block: Block): ElementHit | undefined {
  let kind: ElementTarget['kind'], key: string;
  switch (node.type.name) {
    case 'image': {
      kind = 'image';
      key = keys.get(node)!;
      break;
    }
    case 'codeBlock': {
      kind = node.attrs.language === 'mermaid' ? 'diagram' : 'code';
      key = keys.get(node)!;
      break;
    }
    case 'table':
      kind = 'table'; key = tableKey(node); break;
    case 'tableCell': case 'tableHeader': {
      const row = doc.resolve(from);
      const table = row.node(row.depth - 1);
      kind = 'cell'; key = tableKey(table) + ' [' + row.index(row.depth - 1) + ',' + row.index() + ']';
      break;
    }
    case 'blockquote': {
      const leading = node.firstChild?.firstChild?.text?.slice(0, 20) ?? '';
      const alert = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.exec(leading);
      if (!alert) return;
      kind = 'callout'; key = alert[1].toLowerCase(); break;
    }
    default: return;
  }
  return { element: { block: block.index, kind, key }, from, to: from + node.nodeSize };
}

export function selectedElement(index: BlockIndex, block: Block, from: number, selected: boolean) {
  const pos = index.doc.resolve(from);
  if (selected || pos.nodeAfter?.isAtom) {
    const node = pos.nodeAfter;
    if (node) {
      const hit = identify(index.doc, node, from, block);
      if (hit || selected) return hit;
    }
  }
  for (let depth = pos.depth; depth > 0; depth--) {
    const hit = identify(index.doc, pos.node(depth), pos.before(depth), block);
    if (hit) return hit;
  }
}

export function* findElement(index: BlockIndex, anchor: BookmarkAnchor, preferred: Block | undefined): Generator<void, ElementHit | undefined> {
  const target = anchor.element!;
  const candidates = function* () {
    if (preferred) yield preferred;
    for (const block of index.blocks) if (block !== preferred) yield block;
  };
  function* visit(node: PMNode, from: number, block: Block): Generator<ElementHit | undefined> {
    if (node.isText) return;
    const hit = identify(index.doc, node, from, block);
    if (hit?.element.kind === target.kind && hit.element.key === target.key) yield hit;
    let pos = from + 1;
    for (let i = 0; i < node.childCount; i++) {
      const child = node.child(i);
      if (!child.isText) {
        yield* visit(child, pos, block);
        yield undefined;
      }
      pos += child.nodeSize;
    }
  }
  let best: ElementHit | undefined;
  for (const block of candidates()) {
    const old = block.pos + anchor.offset;
    const node = old < block.pos + block.node.nodeSize && index.doc.nodeAt(old);
    const hinted = node && identify(index.doc, node, old, block);
    if ((!anchor.detached || (block === preferred && block.hash === anchor.fingerprint.block)) &&
        hinted && hinted.element.key === target.key && hinted.element.kind === target.kind) return hinted;
    for (const match of visit(block.node, block.pos, block)) {
      if (match) {
        if (!anchor.detached) return match;
        if (best) return;
        best = match;
      }
      yield;
    }
    if (block === preferred && best) return best;
    yield;
  }
  return best;
}

