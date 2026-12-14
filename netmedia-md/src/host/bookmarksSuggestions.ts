// Review sidecar suggestions against the current TextDocument and apply native text edits.
import { isDeepStrictEqual } from 'node:util';
import * as vscode from 'vscode';
import { MAX_BOOKMARKS, type BookmarkAnchor, type BookmarkMessage, type HostMessage } from '../protocol';
import { ghostSourceHash } from '../shared/ghostSource';
import { pendingSuggestion } from './bookmarksSuggestionFile';
import { bindSuggestions, locateSuggestion, suggestionAt, suggestionEdits, type SuggestionEdit } from './bookmarksSuggestionRange';
import type { AnnotationProject } from './bookmarksStorage';
import type { SuggestionAction } from './bookmarksView';

type Request = Extract<BookmarkMessage, { type: 'suggestionSave' | 'suggestionApplyAll' | 'suggestionAction' }>;
const scheme = 'md-suggestion';
const tell = (message: string) => { void vscode.window.showInformationMessage(message); };
const replacement = (doc: vscode.TextDocument, text: string) =>
  text.replace(/\r?\n/g, doc.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n');

export function projectSuggestion(source: string, anchor: BookmarkAnchor, bind: ReturnType<typeof bindSuggestions>): BookmarkAnchor {
  const suggestion = anchor.suggestion;
  if (!suggestion || !pendingSuggestion(anchor)) return anchor;
  const range = locateSuggestion(source, bind(source, suggestion));
  return { ...anchor, suggestion: { ...suggestion, stale: range?.stale ?? true,
    current: range && { from: range.from, to: range.to } } };
}

export function suggestionReview(context: vscode.ExtensionContext, bind: ReturnType<typeof bindSuggestions>) {
  const snapshots = new Map<string, string>();
  let sequence = 0;
  const busy = new Set<vscode.TextDocument>();
  const discarded = new WeakMap<vscode.TextDocument, { anchor: BookmarkAnchor; until: number }>();
  async function preview(doc: vscode.TextDocument, source: string, edit: SuggestionEdit, name: string) {
    const uri = doc.uri.with({ scheme, query: String(++sequence), fragment: '' });
    const key = uri.toString();
    snapshots.set(key, source.slice(0, edit.from) + replacement(doc, edit.text) + source.slice(edit.to));
    try {
      await vscode.commands.executeCommand('vscode.diff', doc.uri, uri, `${doc.uri.path.split('/').pop()} ↔ suggestion: ${name}`, { override: 'default' });
    } finally { snapshots.delete(key); }
  }
  // Existing hosts without any suggestions do not need to register a virtual content provider.
  let registered = false;
  function show(doc: vscode.TextDocument, source: string, edit: SuggestionEdit, anchor: BookmarkAnchor) {
    if (!registered) {
      context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(scheme, {
        provideTextDocumentContent: uri => snapshots.get(uri.toString()),
      }));
      registered = true;
    }
    return preview(doc, source, edit, anchor.name || anchor.preview || 'Preview');
  }

  async function apply(doc: vscode.TextDocument, source: string, edits: readonly SuggestionEdit[]) {
    if (!edits.length) return true;
    if (doc.isClosed || doc.getText() !== source) return false;
    const change = new vscode.WorkspaceEdit();
    for (const { from, to, text } of edits) {
      change.replace(doc.uri, new vscode.Range(doc.positionAt(from), doc.positionAt(to)), replacement(doc, text));
    }
    return vscode.workspace.applyEdit(change);
  }

  async function receive(doc: vscode.TextDocument, project: AnnotationProject, message: Request, allowed: () => boolean,
      post?: (message: HostMessage) => void, undoAnchor?: BookmarkAnchor) {
    if (busy.has(doc) || !allowed()) return;
    busy.add(doc);
    try {
      const filename = doc.uri.fsPath;
      const row = (id: string) => {
        const value = project.rows.get(id);
        return value?.source === filename ? value.anchor : undefined;
      };
      const finished = async (updates: readonly BookmarkAnchor[]) => {
        for (const anchor of updates) project.put(filename, anchor.id, anchor, false);
        try { await project.flush(); } finally { project.publish(); }
      };
      await project.refresh();
      if (!allowed()) return;
      if (message.type === 'suggestionSave') {
        const previous = row(message.id);
        const reason = message.reason?.trim() || undefined;
        if (!message.target) {
          if (previous?.suggestion && pendingSuggestion(previous)) {
            await finished([{ ...previous, note: reason, suggestion: { ...previous.suggestion, proposed: message.proposed } }]);
          }
          return;
        }
        if (project.rows.has(message.id)) return;
        const by = (await project.author(filename)).slice(0, 512);
        if (!allowed() || project.rows.has(message.id)) return;
        const existing = [...project.rows.values()].filter(r => r.source === filename && r.anchor);
        if (existing.length >= MAX_BOOKMARKS) return tell('Annotation limit reached for this file.');
        const source = doc.getText();
        const { from, to, original, sourceHash } = message.target;
        const suggestion = suggestionAt(source, from, to, message.proposed, by);
        if (ghostSourceHash(source) !== sourceHash || suggestion?.original !== original) return tell('The Markdown source changed. Select the passage again.');
        const preview = original.replace(/\s+/g, ' ').trim().slice(0, 80);
        await finished([{ id: message.id, index: 0, offset: 0, fingerprint: { block: 0, before: null, after: null },
          type: 'suggestion', status: 'open', note: reason, preview, suggestion }]);
        return;
      }

      if (message.type === 'suggestionApplyAll') {
        if (ghostSourceHash(doc.getText()) !== message.sourceHash) return tell('The Markdown source changed. Run Apply All Suggestions again.');
        const active = () => [...project.rows.values()].flatMap(r => r.source === filename && r.anchor && pendingSuggestion(r.anchor) ? [r.anchor] : []);
        const authors = [...new Set(active().map(a => a.suggestion?.author || 'Unknown author'))].sort();
        if (!authors.length) return tell('No open suggestions in this file.');
        const pick = await vscode.window.showQuickPick([{ label: 'All authors', author: undefined },
          ...authors.map(author => ({ label: author, author }))], { title: 'Apply All Suggestions' });
        if (!pick) return;
        await project.refresh();
        const source = doc.getText();
        const selected = active().filter(a => !pick.author || (a.suggestion?.author || 'Unknown author') === pick.author);
        const bound = selected.map(anchor => anchor.suggestion ? { ...anchor, suggestion: bind(source, anchor.suggestion) } : anchor);
        const { edits, stale, overlap } = suggestionEdits(source, bound);
        if (!await apply(doc, source, edits)) return tell('Could not apply suggestions. Review the current Markdown and try again.');
        const ids = new Set(edits.map(edit => edit.id));
        await finished(bound.filter(a => ids.has(a.id)).map(a => ({ ...a, status: 'applied' })));
        tell(`Applied ${edits.length} · Skipped ${stale} stale, ${overlap} overlapping`);
        return;
      }

      const anchor = row(message.id);
      if (!anchor?.suggestion) return;
      if (message.action === 'undo') {
        const undo = discarded.get(doc);
        const expected = undoAnchor ?? (undo && undo.until > Date.now() ? undo.anchor : undefined);
        if (anchor.status === 'discarded' && isDeepStrictEqual(expected, anchor)) {
          if (!undoAnchor) discarded.delete(doc);
          await finished([{ ...anchor, status: 'open' }]);
        }
        return;
      }
      if (!pendingSuggestion(anchor)) return;
      if (message.action === 'discard') {
        const next = { ...anchor, status: 'discarded' } as const;
        await finished([next]);
        const saved = row(anchor.id);
        if (saved?.status === 'discarded' && post) {
          discarded.set(doc, { anchor: saved, until: Date.now() + 5500 });
          post({ type: 'suggestionDiscarded', id: anchor.id });
        }
        return saved?.status === 'discarded' ? saved : undefined;
      }

      const source = doc.getText(), version = doc.version;
      if (message.sourceHash !== ghostSourceHash(source)) return tell('The Markdown source changed. Open the suggestion again.');
      const suggestion = bind(source, anchor.suggestion);
      const range = locateSuggestion(source, suggestion);
      if (!range) return tell('The suggestion’s original passage can no longer be located.');
      const edit = { id: anchor.id, ...range, text: anchor.suggestion.proposed };
      if (message.action === 'preview' || range.stale) await show(doc, source, edit, anchor);
      if (message.action === 'preview') return;
      if (range.stale) {
        const decision = await vscode.window.showWarningMessage('The original passage changed. Review the diff before applying.', 'Apply Anyway');
        if (decision !== 'Apply Anyway') return;
        await project.refresh();
      }
      if (doc.version !== version || !isDeepStrictEqual(row(anchor.id), anchor) || !await apply(doc, source, [edit])) {
        return tell('The suggestion or its source changed. Open it again.');
      }
      await finished([{ ...anchor, suggestion, status: 'applied' }]);
    } finally { busy.delete(doc); }
  }

  async function command(doc: vscode.TextDocument, project: AnnotationProject, id: string, action: SuggestionAction) {
    const saved = await receive(doc, project, { type: 'suggestionAction', id, action, revision: 0,
      sourceHash: action === 'discard' ? undefined : ghostSourceHash(doc.getText()) }, () => !doc.isClosed);
    if (saved && await vscode.window.showInformationMessage('Suggestion discarded', 'Undo') === 'Undo') {
      await receive(doc, project, { type: 'suggestionAction', id, action: 'undo', revision: 0 },
        () => true, undefined, saved);
    }
  }
  return { receive, command };
}
