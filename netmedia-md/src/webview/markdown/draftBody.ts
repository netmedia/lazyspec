// Retain the source around one edited top-level textblock between recovery checkpoints.
import type { Node as PMNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import { composeBody, type SourceMap, withEol } from './markdown';
import { referenceContext } from './nodes/links';

function editedBlock(tr: Transaction, doc: PMNode): number | undefined {
  const step = tr.steps[0];
  if (tr.doc !== doc || tr.steps.length !== 1 || !(step instanceof ReplaceStep) || tr.before.childCount !== doc.childCount) return;
  const start = tr.before.resolve(step.from);
  if (start.depth === 1 && start.parent.isTextblock && step.to <= start.end() && start.parent.sameMarkup(doc.child(start.index(0)))) {
    return start.index(0);
  }
  return undefined;
}

/** One cache per host document load. A projection always starts with the normal minimal-diff composer. */
export class DraftBody {
  private references = referenceContext();
  private doc?: PMNode;
  private index?: number;
  private text?: string;
  private block?: { prefix: string; suffix: string; serialize(node: PMNode): string | undefined };

  constructor(private readonly source: SourceMap, private readonly eol: '\n' | '\r\n') {}

  update(tr: Transaction, doc: PMNode): void {
    const index = editedBlock(tr, doc);
    if (this.doc !== tr.before || index === undefined || this.index !== index) this.block = undefined;
    this.doc = doc;
    this.index = index;
    this.text = undefined;
  }

  read(doc: PMNode): string {
    const references = referenceContext();
    if (doc !== this.doc || references !== this.references) {
      this.references = references;
      this.doc = doc;
      this.index = undefined;
      this.text = undefined;
      this.block = undefined;
    }
    if (this.text !== undefined) return this.text;
    if (this.block && this.index !== undefined) {
      const changed = this.block.serialize(doc.child(this.index));
      if (changed !== undefined) return this.text = this.block.prefix + withEol(changed, this.eol) + this.block.suffix;
    }

    const { text, block } = composeBody(doc, this.source, true, this.index);
    this.block = block && {
      prefix: withEol(text.slice(0, block.from), this.eol),
      suffix: withEol(text.slice(block.to), this.eol),
      serialize: block.serialize,
    };
    return this.text = withEol(text, this.eol);
  }
}
