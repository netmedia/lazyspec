// Pure rule for "always open Markdown in netmedia.md": should a plain-text tab be reopened in the Word view?
// Kept free of the vscode API so the skip rules are unit-tested (alwaysOpen.test.ts).
import { MAX_BYTES, VIEW_TYPE } from '../protocol';

export const REPLACEMENT_MS = 250;

export interface TextTabFacts {
  /** mdEditor.openByDefault */
  enabled: boolean;
  /** True for a plain TabInputText (not a diff, notebook or custom editor). */
  isPlainText: boolean;
  scheme: string;
  path: string;
  isDirty: boolean;
  /** Byte size when known. */
  size?: number;
  /** The user or our Show Source command opened this file as text on purpose. */
  explicitText: boolean;
  association?: string;
}

export const isMarkdownPath = (path: string) => /\.(md|markdown)$/i.test(path);

export function markdownAssociation(path: string, associations: Readonly<Record<string, string>> | undefined) {
  const extension = /\.(md|markdown)$/i.exec(path)?.[1];
  return extension && associations?.['*.' + extension.toLowerCase()];
}

/** Reopen With can deliver the close and open separately, in either order. */
export function isTextReplacement(openedAt: number, closedAt: number, preview: boolean, sameGroup: boolean, sameUri: boolean, wordRemains: boolean) {
  return !preview && sameGroup && sameUri && !wordRemains && Math.abs(openedAt - closedAt) <= REPLACEMENT_MS;
}

export function shouldReopenInWord(f: TextTabFacts): boolean {
  if (!f.enabled || !f.isPlainText || f.scheme !== 'file' || f.isDirty || f.explicitText) return false;
  if (f.association !== undefined && f.association !== VIEW_TYPE) return false;
  if (!isMarkdownPath(f.path)) return false;
  return f.size === undefined || f.size <= MAX_BYTES;
}

/** Explicit-text marks per URI: kept while any text tab of that URI is open, dropped when the last one closes. */
export class ExplicitMarks {
  private readonly uris = new Set<string>();
  mark(uri: string) { this.uris.add(uri); }
  has(uri: string) { return this.uris.has(uri); }
  /** A text tab of `uri` closed; `stillOpen` is how many text tabs of it remain. */
  closed(uri: string, stillOpen: number) { if (stillOpen === 0) this.uris.delete(uri); }
}
