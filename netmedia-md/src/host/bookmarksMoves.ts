// Move annotation sidecars on known renames or a unique majority of matching orphan selectors.
import * as vscode from 'vscode';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { MAX_BYTES, type BookmarkAnchor } from '../protocol';
import { pathKey as fileKey } from '../shared/imageRefs';
import { inside, pathKey } from './workspace';
import type { AnnotationProject } from './bookmarksStorage';
import { annotationSourceStat } from './bookmarksSourceStat';
import { locateSuggestion } from './bookmarksSuggestionRange';
import { scopedTarget } from './trust';

interface SourceRows {
  project: AnnotationProject;
  uri: vscode.Uri;
  anchors: BookmarkAnchor[];
}
interface RenameHint { projectDir: string; source: string; ids: string[] }

const key = (uri: vscode.Uri) => uri.authority.toLowerCase() + '\0' + pathKey(uri);
function sourceRows(project: AnnotationProject): SourceRows[] {
  const sources = new Map<string, SourceRows>();
  for (const { source, anchor } of project.rows.values()) {
    if (!anchor) continue;
    const id = fileKey(source);
    const group = sources.get(id) ?? { project, uri: vscode.Uri.file(source), anchors: [] };
    group.anchors.push(anchor);
    sources.set(id, group);
  }
  return [...sources.values()];
}

function orphanSignature(groups: SourceRows[]) {
  const hash = createHash('sha256');
  for (const group of groups.sort((a, b) => a.uri.fsPath.localeCompare(b.uri.fsPath) || a.project.dir.localeCompare(b.project.dir))) {
    hash.update(JSON.stringify([group.project.dir, group.uri.fsPath]));
    for (const a of group.anchors.slice().sort((a, b) => a.id.localeCompare(b.id))) {
      hash.update(JSON.stringify([a.id, a.index, a.offset, a.fingerprint, a.preview, a.quote, a.endQuote, a.position,
        a.lineHint, a.element, a.targetNode, a.unanchored, a.suggestion]));
    }
  }
  return hash.digest('hex');
}

export function createAnnotationMoves(projects: () => Iterable<AnnotationProject>,
    projectOf: (uri: vscode.Uri) => AnnotationProject | undefined, state?: vscode.Memento) {
  let chain = Promise.resolve();
  const stats = new Map<string, { expires: number; missing: boolean }>();
  const misses = new WeakMap<vscode.TextDocument, { version: number; signature: string }>();
  const deferredRenames = new Map<string, RenameHint[]>();
  const hintKey = (uri: vscode.Uri) => 'mdEditor.annotationRename.' + createHash('sha256').update(key(uri)).digest('hex');
  const hintsFor = (uri: vscode.Uri) => deferredRenames.get(hintKey(uri)) ?? state?.get<RenameHint[]>(hintKey(uri)) ?? [];
  async function setHints(uri: vscode.Uri, hints: RenameHint[]) {
    const id = hintKey(uri);
    if (hints.length) deferredRenames.set(id, hints);
    else deferredRenames.delete(id);
    await state?.update(id, hints.length ? hints : undefined);
  }
  const invalidate = () => stats.clear();
  const currentMissing = async (uri: vscode.Uri) => (await annotationSourceStat(uri)).missing === true;
  async function wasMissing(uri: vscode.Uri) {
    const id = key(uri), cached = stats.get(id);
    if (cached && Date.now() < cached.expires) return cached.missing;
    const missing = await currentMissing(uri);
    if (stats.size >= 4096) stats.delete(stats.keys().next().value!);
    stats.set(id, { expires: Date.now() + 2000, missing });
    return missing;
  }
  function queue(task: () => Promise<void>) {
    const result = chain.then(task);
    chain = result.catch(() => {});
    return result;
  }

  async function transfer(group: SourceRows, target: vscode.Uri, relocated?: ReadonlyMap<string, BookmarkAnchor>, valid?: () => Promise<boolean>) {
    const destination = projectOf(target);
    if (!destination) return false;
    await destination.ready;
    const moves = group.anchors.map(expected => ({ expected, replacement: relocated?.get(expected.id) ?? expected }));
    return group.project.moveRows(group.uri.fsPath, destination, target.fsPath, moves, valid);
  }

  async function retryRename(project: AnnotationProject, uri: vscode.Uri, ids: string[], target: vscode.Uri) {
    await project.refresh();
    const anchors = ids.flatMap(id => {
      const row = project.rows.get(id);
      return row?.anchor && fileKey(row.source) === fileKey(uri.fsPath) ? [row.anchor] : [];
    });
    return !anchors.length || transfer({ project, uri, anchors }, target);
  }

  function rename(files: vscode.FileRenameEvent['files']) {
    invalidate();
    return queue(async () => {
      const pairs = files.filter(({ oldUri, newUri }) => oldUri.scheme === 'file' && newUri.scheme === 'file')
        .sort((a, b) => b.oldUri.path.length - a.oldUri.path.length);
      const stores = [...projects()];
      await Promise.all(stores.map(store => store.ready));
      const groups = stores.flatMap(sourceRows);
      let pending = groups.flatMap(group => {
        const pair = pairs.find(({ oldUri }) => inside(group.uri, oldUri));
        if (!pair) return [];
        const depth = pair.oldUri.path.split('/').filter(Boolean).length;
        const tail = group.uri.path.split('/').filter(Boolean).slice(depth);
        return [{ group, target: tail.length ? vscode.Uri.joinPath(pair.newUri, ...tail) : pair.newUri }];
      });
      for (const delay of [0, 50, 150]) {
        if (!pending.length) break;
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        const failed: typeof pending = [];
        for (const item of pending) {
          try {
            const { group, target } = item;
            const moved = delay ? await retryRename(group.project, group.uri, group.anchors.map(a => a.id), target) : await transfer(group, target);
            if (!moved) failed.push(item);
          } catch { failed.push(item); }
        }
        pending = failed;
      }
      if (pending.length) void vscode.window.showWarningMessage('Some annotations could not follow the rename. Their sidecars were kept. Reopen the renamed file to retry.');
      for (const { group, target } of pending) {
        const source = group.uri.fsPath, projectDir = group.project.dir;
        const hints = hintsFor(target).filter(h => h.source !== source || h.projectDir !== projectDir);
        await setHints(target, [...hints, { projectDir, source, ids: group.anchors.map(a => a.id) }]);
      }
    });
  }

  function recover(input: vscode.TextDocument | vscode.Uri, orphanChange = false) {
    let document = 'getText' in input ? input : undefined;
    const uri = 'getText' in input ? input.uri : input;
    let version = document?.version;
    if (uri.scheme !== 'file' || !/\.(?:md|markdown)$/i.test(uri.path)) return Promise.resolve();
    const obsolete = () => document?.isClosed || document?.version !== version;
    return queue(async () => {
      if (obsolete()) return;
      const destination = projectOf(uri);
      if (!destination) return;
      await destination.ready;
      const target = key(uri);
      // A confirmed folder rename can remove the old parent too. Retry its exact IDs
      // and destination on open without treating an absent directory as orphan evidence.
      const waiting = hintsFor(uri);
      if (waiting.length) {
        if (orphanChange || !document || (await annotationSourceStat(uri)).size === undefined) return;
        const failed: RenameHint[] = [];
        for (const hint of waiting) {
          const project = [...projects()].find(p => p.dir === hint.projectDir);
          if (!project) { failed.push(hint); continue; }
          const old = vscode.Uri.file(hint.source);
          if ((await annotationSourceStat(old)).size !== undefined) continue;
          if (!await retryRename(project, old, hint.ids, uri).catch(() => false)) failed.push(hint);
        }
        await setHints(uri, failed);
        return;
      }
      const stores = [...projects()];
      await Promise.all(stores.map(store => store.ready));
      const groups = stores.flatMap(sourceRows);
      if (groups.some(group => group.project === destination && key(group.uri) === target)) return;
      const orphans: SourceRows[] = [];
      for (const group of groups) {
        if (obsolete()) return;
        if (group.project !== destination && !(vscode.workspace.getWorkspaceFolder(uri) && vscode.workspace.getWorkspaceFolder(group.uri))) continue;
        if (await wasMissing(group.uri)) orphans.push(group);
      }
      if (obsolete()) return;
      if (!document) {
        if (!orphans.length || !await scopedTarget(uri, vscode.Uri.file(destination.root))) return;
        const { size } = await annotationSourceStat(uri);
        if (size === undefined || size > MAX_BYTES) return;
        document = await vscode.workspace.openTextDocument(uri);
        version = document.version;
      }
      const signature = orphanSignature(orphans);
      const previous = misses.get(document);
      if (previous?.signature === signature && (orphanChange || previous.version === version)) return;
      const miss = () => misses.set(document!, { version: version!, signature });
      if (!orphans.length) { miss(); return; }
      const source = document.getText();
      if (source.length > MAX_BYTES) { miss(); return; }
      const { annotationProjection } = await import('./bookmarksProjection');
      const projection = await annotationProjection(source);
      let winner: { group: SourceRows; relocated: Map<string, BookmarkAnchor> } | undefined;
      for (const group of orphans) {
        let hits = 0;
        const relocated = new Map<string, BookmarkAnchor>();
        for (const anchor of group.anchors) {
          if (obsolete()) return;
          const suggestion = anchor.suggestion;
          if (suggestion) {
            if (locateSuggestion(source, suggestion)?.stale === false) hits++;
          } else {
            const detached = { ...anchor, detached: true };
            const found = !anchor.unanchored && (anchor.quote || anchor.element || anchor.fingerprint.block)
              ? await projection.relocate(detached) : undefined;
            if (found) hits++;
            relocated.set(anchor.id, found ?? detached);
          }
        }
        if (hits * 2 <= group.anchors.length || !await currentMissing(group.uri)) continue;
        if (winner) { miss(); return; }
        winner = { group, relocated };
      }
      if (!winner) { miss(); return; }
      const active = winner.group;
      const group = sourceRows(active.project).find(group => key(group.uri) === key(active.uri));
      if (!group || !isDeepStrictEqual(group.anchors, active.anchors)) return;
      const ids = new Set(active.anchors.map(anchor => anchor.id));
      const before = fileKey(active.uri.fsPath), after = fileKey(uri.fsPath);
      const valid = async () => await currentMissing(active.uri) && (await annotationSourceStat(uri)).size !== undefined &&
        !obsolete() && ![...destination.rows.values()].some(row => row.anchor && fileKey(row.source) === after) &&
        ![...active.project.rows.values()].some(row => row.anchor && fileKey(row.source) === before && !ids.has(row.anchor.id));
      await transfer(active, uri, winner.relocated, valid);
    });
  }
  return { rename, recover, invalidate, hasDeferredRename: (uri: vscode.Uri) => hintsFor(uri).length > 0 };
}
