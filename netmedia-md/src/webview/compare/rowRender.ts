// Render aligned comparison cells and highlight paired nested structures.
import { DOMSerializer } from '@tiptap/pm/model';
import { setImageBase } from '../markdown/nodes/images';
import { el } from '../menus/popup';
import { children, type Block } from '../changes/diff';
import type { Change } from '../changes/types';
import { alignBlocks } from '../changes/blockAlign';
import { emphasizeChanges } from './inlineDiff';
import type { CompareBlock, CompareRow } from './rows';

export function cell(block: CompareBlock | undefined, kind: CompareRow['kind'], base: string) {
  const row = el('div', `md-compare-row md-compare-${kind}`);
  const content = el('div', 'md-compare-cell');
  if (!block) {
    row.classList.add('md-compare-gap');
    row.setAttribute('aria-hidden', 'true');
  } else {
    if ('frontmatter' in block) content.append(el('pre', 'md-compare-frontmatter', block.frontmatter));
    else {
      setImageBase(base);
      content.append(DOMSerializer.fromSchema(block.node.type.schema).serializeNode(block.node));
      content.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(checkbox => {
        checkbox.disabled = true;
        checkbox.setAttribute('aria-label', checkbox.checked ? 'Completed task' : 'Incomplete task');
      });
    }
  }
  row.append(content);
  return { row, content };
}

function nested(block: Block, dom: HTMLElement) {
  const type = block.node.type.name;
  const tag = ({ table: 'tr', tableRow: 'td,th', bulletList: 'li', orderedList: 'li', taskList: 'li' } as Record<string, string>)[type];
  if (!tag) return [];
  const table = dom.matches('table') ? dom : dom.querySelector('table');
  const elements = type === 'table' ? Array.from(dom.querySelectorAll<HTMLElement>('tr')).filter(row => row.closest('table') === table)
    : Array.from(dom.children).filter((child): child is HTMLElement => child instanceof HTMLElement && child.matches(tag));
  return children(block, type === 'table' ? 'table' : type === 'tableRow' ? 'cell' : 'list')
    .flatMap((child, i) => elements[i] ? [{ ...child, dom: elements[i] }] : []);
}

type TableRowPair = [HTMLElement, HTMLElement];

function tableGap(columns: number): HTMLTableRowElement {
  const row = el('tr', 'md-compare-table-gap');
  row.setAttribute('aria-hidden', 'true');
  const cell = el('td', '');
  cell.colSpan = Math.max(1, columns);
  row.append(cell);
  return row;
}

function markPair(a: Block, b: Block, left: HTMLElement, right: HTMLElement, bases: [string, string], changes: Change[], tableRows: TableRowPair[]) {
  const old = nested(a, left), fresh = nested(b, right);
  if (old.length && fresh.length) {
    const table = a.node.type.name === 'table' && b.node.type.name === 'table';
    const oldBody = table ? old[0].dom.parentElement : undefined, newBody = table ? fresh[0].dom.parentElement : undefined;
    for (const pair of alignBlocks(old, fresh)) {
      const x = pair.original === undefined ? undefined : old[pair.original];
      const y = pair.modified === undefined ? undefined : fresh[pair.modified];
      if (table && oldBody && newBody) {
        const oldRow = x?.dom ?? tableGap(a.node.firstChild?.childCount ?? 1);
        const newRow = y?.dom ?? tableGap(b.node.firstChild?.childCount ?? 1);
        oldBody.append(oldRow);
        newBody.append(newRow);
        tableRows.push([oldRow, newRow]);
      }
      if (pair.kind === 'equal') continue;
      if (x && y) markPair(x, y, x.dom, y.dom, bases, changes, tableRows);
      else {
        const item = x ?? y;
        if (!item) continue;
        const change = changes.find(c => (x ? c.kind === 'removed' || c.kind === 'moved' : c.kind === 'added' || c.kind === 'moved') &&
          (x ? c.baseLines?.from === item.lines.from && c.removedMarkdown === item.md : c.from === item.pos));
        if (change) item.dom.dataset.compareChange = String(change.id);
        if (change?.kind === 'moved') item.dom.classList.add('md-compare-moved-element');
        else item.dom.classList.add(x ? 'md-compare-word-deleted' : 'md-compare-word-added', 'md-compare-element');
      }
    }
  } else {
    const change = changes.find(c => c.kind === 'changed' && c.from >= b.pos && c.from < b.pos + b.node.nodeSize);
    if (change) left.dataset.compareChange = right.dataset.compareChange = String(change.id);
    emphasizeChanges(left, right, ...bases);
  }
}

export function renderRow(model: CompareRow, bases: [string, string]) {
  const original = cell(model.original, model.kind, bases[0]), modified = cell(model.modified, model.kind, bases[1]);
  const tableRows: TableRowPair[] = [];
  const left = original.content.firstElementChild, right = modified.content.firstElementChild;
  if (model.kind === 'changed' && left instanceof HTMLElement && right instanceof HTMLElement) {
    if (model.original && 'node' in model.original && model.modified && 'node' in model.modified)
      markPair(model.original, model.modified, left, right, bases, model.changes, tableRows);
    else emphasizeChanges(left, right, ...bases);
  }
  for (const change of model.changes) {
    if (change.detail !== 'link' && change.detail !== 'image') continue;
    const values = el('div', 'md-compare-values');
    values.dataset.compareChange = String(change.id);
    values.append(el('span', 'md-change-removed', change.previousValue), document.createTextNode(' → '), el('span', 'md-change-inserted', change.currentValue));
    modified.content.append(values);
  }
  for (const side of [original, modified]) {
    for (const table of side.content.querySelectorAll('table')) {
      if (table.parentElement?.classList.contains('tableWrapper')) continue;
      const wrapper = el('div', 'tableWrapper');
      table.replaceWith(wrapper);
      wrapper.append(table);
    }
  }
  const gutter = el('div', `md-compare-gutter-row md-compare-${model.kind}`);
  if (model.kind !== 'equal') {
    const kind = model.changes.length && model.changes.every(change => change.kind === 'moved') ? 'moved' : model.kind;
    gutter.className = `md-compare-gutter-row md-compare-${kind}`;
    const glyphs = { added: '+', removed: '−', changed: '~', moved: '↕' };
    gutter.append(el('span', 'md-compare-glyph', glyphs[kind]));
  }
  return { original, modified, gutter, model, tableRows };
}
