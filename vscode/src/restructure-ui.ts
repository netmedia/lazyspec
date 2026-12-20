// The Plan's right-click menus and drag and drop for moving, renaming and adding: a story to another change (or a
// new one), a change to another module (or a new one), their names, a new story in a change, a new change in a
// module. What is written is src/restructure.ts's; this asks, shows and reloads.

import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import { Change, groupOrder, itemTitle, Project } from './model';
import { renameConfigGroup, slug } from './ops';
import { isStoryChange } from './links-stories';
import { Node } from './tree';
import { changeStories } from './stories';
import { storyFiles } from './links-stories';
import { addStory, createChange, groupIdMap, mentionsOf, moveStory, renameChangeFolder, renameChangeFolders, renamedFolder, renameStory, renumberChanges, renumberGroups, reorderStory, replaceMentions, setChangeTitle, setGroupOf, storyKeyOf } from './restructure';

export interface Deps {
  projects(): Project[];
  reload(): void;
  /** A new module (asks its name, what it is, what it requires); its id, or undefined when cancelled. */
  newGroup(p: Project): Promise<string | undefined>;
  planSelection(): readonly Node[];
  /** The Plan's sort (name, name-desc, recent): changes can be put in order only by name. */
  sort(): string;
}

export const PLAN_MIME = 'application/vnd.code.tree.lazyspec.plan';
const NEW = '\u0000new';
const kebab = (v: string) => (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v.trim()) ? undefined : 'kebab-case: lowercase words with hyphens');
const isHr = (c: Change) => /^hr/i.test(c.workflow.language || '');
type StoryNode = Extract<Node, { kind: 'story' }>;
type ChangeNode = Extract<Node, { kind: 'change' }>;

/** The nodes a command is for: the ones selected (when the row clicked is among them), else the row. */
function nodesOf<K extends Node['kind']>(kind: K, n: Node | undefined, ns: Node[] | undefined, sel: readonly Node[]): Extract<Node, { kind: K }>[] {
  const pick = (ns && ns.length > 1 ? ns : n ? [n] : [...sel]).filter(x => x.kind === kind) as Extract<Node, { kind: K }>[];
  return pick;
}

export function registerRestructure(context: vscode.ExtensionContext, deps: Deps): vscode.TreeDragAndDropController<Node> {
  const reg = (id: string, fn: (...a: never[]) => unknown) => context.subscriptions.push(vscode.commands.registerCommand(id, fn as (...a: unknown[]) => unknown));
  const fail = (e: unknown) => { void vscode.window.showErrorMessage(`Not done: ${(e as Error).message}`); };
  const groupWord = (p: Project) => (p.config.groupLabel || 'Group').toLowerCase();

  /** The change to move a story to: another active change (by module), or a new one beside the story's own. */
  async function pickChange(p: Project, from: Change, title: string): Promise<Change | 'new' | undefined> {
    const others = p.changes.filter(c => !c.archived && c.dir !== from.dir && (isStoryChange(c) || c.workflow.name === 'stories'));
    const items: (vscode.QuickPickItem & { c?: Change; add?: boolean })[] = [{ label: '$(add) New change...', description: `in ${p.groupTitle(from.group)}`, add: true }];
    for (const g of p.groups(others)) {
      if (p.grouping) { items.push({ label: p.groupTitle(g.id), kind: vscode.QuickPickItemKind.Separator }); }
      for (const c of g.changes) { items.push({ label: itemTitle(c), description: c.name, c }); }
    }
    const r = await vscode.window.showQuickPick(items, { title, placeHolder: 'Move to which change?', ignoreFocusOut: true, matchOnDescription: true });
    return !r ? undefined : r.add ? 'new' : r.c;
  }
  /** A new change beside another: its title asked, its folder from it, the same module, the same schema. */
  async function newChangeBeside(p: Project, from: Change, group = from.group): Promise<Change | undefined> {
    const title = (await vscode.window.showInputBox({ title: 'LazySpec: New Change', prompt: 'The new change: its title', ignoreFocusOut: true, validateInput: v => v.trim() ? undefined : 'A title is needed' }))?.trim();
    if (!title) { return undefined; }
    let name = slug(title) || 'new-change', n = 1;
    while (fs.existsSync(path.join(p.osDir, 'changes', name))) { n++; name = `${slug(title)}-${n}`; }
    const dir = createChange(p.osDir, name, from.workflow.name === 'stories' ? 'stories' : (from.workflow.name || 'stories'), group, title, isHr(from));
    deps.reload();
    return deps.projects().flatMap(x => x.changes).find(c => c.dir === dir);
  }

  /** Stories to another change: each with its pieces; the change's own order for the ones that stay. */
  async function moveStories(stories: StoryNode[], to: Change) {
    const from = stories[0].change;
    for (const s of stories) { moveStory(from.dir, to.dir, s.story.id); }
    deps.reload();
    void vscode.window.showInformationMessage(`Moved ${stories.length === 1 ? stories[0].story.id || stories[0].story.title : `${stories.length} stories`} to ${itemTitle(to)}. Undo shows what changed.`);
  }
  reg('lazyspec.moveStory', async (n?: Node, ns?: Node[]) => {
    const stories = nodesOf('story', n, ns, deps.planSelection());
    if (!stories.length || stories.some(s => !s.story.id)) { void vscode.window.showInformationMessage('Move works on stories that have an ID (REZ-R-15).'); return; }
    const { project: p, change: from } = stories[0];
    try {
      let to = await pickChange(p, from, `LazySpec: Move ${stories.length === 1 ? stories[0].story.id : `${stories.length} stories`}`);
      if (!to) { return; }
      if (to === 'new') { to = await newChangeBeside(p, from); if (!to) { return; } }
      await moveStories(stories, to);
    } catch (e) { fail(e); deps.reload(); }
  });
  reg('lazyspec.renameStory', async (n?: Node) => {
    const s = nodesOf('story', n, undefined, deps.planSelection())[0];
    if (!s) { return; }
    const title = (await vscode.window.showInputBox({ title: `LazySpec: Rename ${s.story.id}`, prompt: 'The story\'s title (its ID stays)', value: s.story.title, ignoreFocusOut: true, validateInput: v => v.trim() ? undefined : 'A title is needed' }))?.trim();
    if (!title || title === s.story.title) { return; }
    try { renameStory(s.change.dir, s.story.id, title); deps.reload(); } catch (e) { fail(e); }
  });

  /** Changes to another module (x-group), or none; a new module is asked for first. */
  async function moveChanges(p: Project, changes: Change[], group: string) {
    for (const c of changes) { setGroupOf(c.dir, group); }
    deps.reload();
    const left = deps.projects().flatMap(x => x.changes).filter(c => changes.some(k => k.dir === c.dir) && c.group !== group);
    if (left.length) { void vscode.window.showWarningMessage(`${left.map(c => c.name).join(', ')} stays in ${p.groupTitle(left[0].group)}: its module comes from its title or folder name (g${left[0].group}-), not x-group.`); }
    else { void vscode.window.showInformationMessage(`Moved ${changes.length === 1 ? itemTitle(changes[0]) : `${changes.length} changes`} to ${p.groupTitle(group)}. Undo shows what changed.`); }
  }
  reg('lazyspec.moveChange', async (n?: Node, ns?: Node[]) => {
    const cs = nodesOf('change', n, ns, deps.planSelection()).filter(x => !x.change.archived);
    if (!cs.length) { return; }
    const p = cs[0].project;
    try {
      const ids = [...new Set([...p.config.groups.map(g => g.id), ...p.changes.filter(c => !c.archived).map(c => c.group).filter(g => g)])];
      const here = new Set(cs.map(x => x.change.group));
      const r = await vscode.window.showQuickPick([
        ...ids.map(id => ({ label: p.groupTitle(id), description: here.has(id) ? (here.size === 1 ? 'now' : 'some are here') : p.groupDef(id)?.description || '', id })),
        { label: `No ${groupWord(p)}`, description: here.has('') ? 'now' : '', id: '' },
        { label: `$(add) New ${groupWord(p)}...`, description: 'added to openspec/config.yaml', id: NEW },
      ], { title: `LazySpec: Move ${cs.length === 1 ? itemTitle(cs[0].change) : `${cs.length} changes`}`, placeHolder: `Move to which ${groupWord(p)}?`, ignoreFocusOut: true });
      if (!r) { return; }
      const group = r.id === NEW ? await deps.newGroup(p) : r.id;
      if (group === undefined) { return; }
      await moveChanges(p, cs.map(x => x.change), group);
    } catch (e) { fail(e); deps.reload(); }
  });

  reg('lazyspec.renameChange', async (n?: Node) => {
    const cn = nodesOf('change', n, undefined, deps.planSelection())[0] as ChangeNode | undefined;
    if (!cn || cn.change.archived) { return; }
    const { project: p, change: c } = cn;
    const title = (await vscode.window.showInputBox({ title: `LazySpec: Rename ${c.name}`, prompt: 'The change\'s title (the first heading of its main document)', value: c.title || c.name, ignoreFocusOut: true, validateInput: v => v.trim() ? undefined : 'A title is needed' }))?.trim();
    if (!title) { return; }
    const folder = (await vscode.window.showInputBox({ title: `LazySpec: Rename ${c.name}`, prompt: 'Its folder (openspec/changes/...): Enter keeps what is proposed; its number or g<id>- prefix is kept', value: renamedFolder(c.name, slug(title) || c.name), ignoreFocusOut: true, validateInput: v => kebab(v) || (v.trim() !== c.name && fs.existsSync(path.join(p.osDir, 'changes', v.trim())) ? 'That folder is there already' : undefined) }))?.trim();
    if (!folder) { return; }
    try {
      const main = c.docs.find(d => d.files.includes(c.path));
      if (title !== c.title) { setChangeTitle(c.path, title, main ? [main.title] : []); }
      if (folder !== c.name) {
        const hits = mentionsOf(p.osDir, c.name, c.dir);
        const files = hits.map(f => path.relative(p.root, f).replace(/\\/g, '/'));
        let rewrite = false;
        if (hits.length) {
          const a = await vscode.window.showWarningMessage(`${hits.length} document(s) in other changes name "${c.name}": ${files.slice(0, 4).join(', ')}${hits.length > 4 ? ', ...' : ''}. Name "${folder}" there too?`, { modal: true }, 'Update them', 'Leave them');
          if (!a) { deps.reload(); return; }
          rewrite = a === 'Update them';
        }
        renameChangeFolder(p.osDir, c.name, folder);
        if (rewrite) { replaceMentions(hits, c.name, folder); }
      }
      deps.reload();
    } catch (e) { fail(e); deps.reload(); }
  });
  reg('lazyspec.renameGroup', async (n?: Node) => {
    if (!n || n.kind !== 'group' || !n.id) { return; }
    const p = n.project;
    const name = (await vscode.window.showInputBox({ title: `LazySpec: Rename ${p.groupTitle(n.id)}`, prompt: `The ${groupWord(p)}'s name (its id ${n.id} stays: the changes name it)`, value: p.groupDef(n.id)?.name || '', ignoreFocusOut: true, validateInput: v => v.trim() ? undefined : 'A name is needed' }))?.trim();
    if (!name) { return; }
    try { renameConfigGroup(p, n.id, name); deps.reload(); } catch (e) { fail(e); }
  });

  reg('lazyspec.addStory', async (n?: Node) => {
    const cn = nodesOf('change', n, undefined, deps.planSelection())[0] as ChangeNode | undefined;
    if (!cn || cn.change.archived) { return; }
    const { project: p, change: c } = cn;
    try {
      const title = (await vscode.window.showInputBox({ title: `LazySpec: New Story in ${itemTitle(c)}`, prompt: 'The story\'s title', placeHolder: 'Otkazivanje upita', ignoreFocusOut: true, validateInput: v => v.trim() ? undefined : 'A title is needed' }))?.trim();
      if (!title) { return; }
      // Its capability (the spec file): one the change has, or a new one.
      let cap = c.caps[0]?.name || '';
      if (c.caps.length) {
        const r = await vscode.window.showQuickPick([...c.caps.map(x => ({ label: x.name, description: `${x.requirements.length} requirements`, v: x.name })), { label: '$(add) New capability...', description: 'a spec of its own', v: NEW }], { title: `LazySpec: New Story - ${title}`, placeHolder: 'In which capability (spec)?', ignoreFocusOut: true });
        if (!r) { return; }
        cap = r.v === NEW ? '' : r.v;
      }
      if (!cap) {
        const x = (await vscode.window.showInputBox({ title: `LazySpec: New Story - ${title}`, prompt: 'The capability (spec folder, kebab-case)', value: slug(c.title || c.name), ignoreFocusOut: true, validateInput: kebab }))?.trim();
        if (!x) { return; }
        cap = x;
      }
      // Its id key (AGE of AGE-R-03): the change's own; else one of keys.yaml's, or typed.
      let key = storyKeyOf(c.dir);
      if (!key) {
        const keys = p.keys.keys.filter(k => !k.group || !c.group || k.group === c.group);
        if (keys.length) {
          const r = await vscode.window.showQuickPick([...keys.map(k => ({ label: k.key, description: k.name, v: k.key })), { label: '$(edit) Another key...', description: '', v: NEW }], { title: `LazySpec: New Story - ${title}`, placeHolder: 'The key of its IDs (KEY-R-01)', ignoreFocusOut: true });
          if (!r) { return; }
          key = r.v === NEW ? '' : r.v;
        }
        if (!key) {
          key = (await vscode.window.showInputBox({ title: `LazySpec: New Story - ${title}`, prompt: 'The key of its IDs: 2 to 6 capitals (AGE: AGE-R-01)', ignoreFocusOut: true, validateInput: v => (/^[A-Z][A-Z0-9]{1,5}$/.test(v.trim()) ? undefined : '2 to 6 capitals or digits, e.g. AGE') }))?.trim() || '';
          if (!key) { return; }
        }
      }
      const pr = await vscode.window.showQuickPick([{ label: 'P2', description: 'normal', v: 'P2' }, { label: 'P1', description: 'must have', v: 'P1' }, { label: 'P3', description: 'nice to have', v: 'P3' }], { title: `LazySpec: New Story - ${title}`, placeHolder: 'Its priority', ignoreFocusOut: true });
      if (!pr) { return; }
      const paragraph = (await vscode.window.showInputBox({ title: `LazySpec: New Story - ${title}`, prompt: 'The story: who, what and why in a sentence or two (optional: Enter leaves a line to fill in)', ignoreFocusOut: true }))?.trim();
      if (paragraph === undefined) { return; }
      const made = addStory(c.dir, p.osDir, { cap, title, key, priority: pr.v, paragraph, hr: isHr(c) });
      deps.reload();
      void vscode.window.showInformationMessage(`Added ${made.id} ${title} to ${itemTitle(c)}: the requirement with a scenario, a task group, its justification (Made up until filled in) and dev notes.`);
      await vscode.commands.executeCommand('lazyspec.openAt', made.file, made.line, title);
    } catch (e) { fail(e); deps.reload(); }
  });
  reg('lazyspec.addChange', async (n?: Node) => {
    if (!n || n.kind !== 'group') { return; }
    await vscode.commands.executeCommand('lazyspec.newChange', { root: n.project.root, group: n.id });
  });

  /** Where a thing goes in a list: before another (null: last), or one step up or down. */
  type Where = { before: string | null } | { step: -1 | 1 };
  const place = (list: string[], id: string, w: Where): string[] | null => {
    const i = list.indexOf(id);
    if (i < 0) { return null; }
    const rest = list.filter(x => x !== id);
    let at: number;
    if ('step' in w) { at = i + w.step; if (at < 0 || at > rest.length) { return null; } }
    else { at = w.before === null ? rest.length : rest.indexOf(w.before); if (at < 0) { return null; } }
    rest.splice(at, 0, id);
    return rest.join('\u0000') === list.join('\u0000') ? null : rest;
  };

  /** A change among those of its module: the number in front of the folders counted again (by name is the order). */
  async function reorderChange(p: Project, c: Change, w: Where) {
    if (deps.sort() !== 'name') { void vscode.window.showInformationMessage('Changes are put in order by name: set the Plan\'s sort to name (Sort in the Plan\'s ... menu) first.'); return; }
    const list = p.changes.filter(x => !x.archived && x.group === c.group).sort((a, b) => a.name.localeCompare(b.name)).map(x => x.name);
    const next = place(list, c.name, w);
    if (!next) { return; }
    const renames = renumberChanges(next);
    if (!renames.length) { return; }
    const hits = mentionsOf(p.osDir, renames.map(r => r.from));
    let rewrite = true;
    if (hits.length) {
      const a = await vscode.window.showWarningMessage(`The order of changes is the number in front of their folders: ${renames.length} get a new name (${renames.slice(0, 3).map(r => `${r.from} → ${r.to}`).join(', ')}${renames.length > 3 ? ', ...' : ''}). ${hits.length} document(s) name them: update the names there too?`, { modal: true }, 'Update them', 'Leave them');
      if (!a) { return; }
      rewrite = a === 'Update them';
    }
    if (rewrite && hits.length) { replaceMentions(hits, Object.fromEntries(renames.map(r => [r.from, r.to]))); }
    renameChangeFolders(p.osDir, renames);
    deps.reload();
  }
  /** A module among the numbered ones: the numbers in use handed out again in the new order, everywhere an id is. */
  async function reorderGroup(p: Project, id: string, w: Where) {
    const ids = [...new Set([...p.config.groups.map(g => g.id), ...p.changes.map(c => c.group).filter(g => g)])].filter(g => /^\d+$/.test(g)).sort((a, b) => groupOrder(a) - groupOrder(b));
    if (!/^\d+$/.test(id) || ('before' in w && w.before !== null && !/^\d+$/.test(w.before))) { void vscode.window.showInformationMessage(`Only ${groupWord(p)}s with a number as their id (1, 2, 3 ...) can be put in order.`); return; }
    const next = place(ids, id, w);
    if (!next) { return; }
    const map = groupIdMap(next);
    const lines = Object.entries(map).map(([from, to]) => `${p.groupTitle(from)} → ${to}`);
    const ok = await vscode.window.showWarningMessage(`The order of ${groupWord(p)}s is their number: ${lines.length} get a new one (${lines.join('; ')}).`, { modal: true, detail: `Changed in config.yaml (ids, requires, saved wholes), keys.yaml and the x-group of every change. Folders named g<id>- keep their names: x-group decides. Undo shows it all.` }, 'Reorder');
    if (!ok) { return; }
    renumberGroups(p.osDir, p.changes.map(c => ({ dir: c.dir, group: c.group })), map);
    deps.reload();
  }
  const storyIds = (c: Change) => changeStories(storyFiles(c)).map(x => x.id).filter(x => x);
  function reorderStories(c: Change, ids: string[], w: Where) {
    const list = storyIds(c);
    const first = ids[0];
    if ('step' in w) {
      const i = list.indexOf(first);
      const before = w.step < 0 ? list[i - 1] : list[i + 2] ?? null;
      if (i < 0 || (w.step < 0 && i === 0) || (w.step > 0 && i === list.length - 1)) { return; }
      reorderStory(c.dir, first, before ?? null);
    } else { for (const id of ids) { if (id !== w.before) { reorderStory(c.dir, id, w.before); } } }
    deps.reload();
  }
  const step = (d: -1 | 1) => async (n?: Node, ns?: Node[]) => {
    const node = n || deps.planSelection()[0];
    if (!node) { return; }
    try {
      if (node.kind === 'story' && node.story.id) { reorderStories(node.change, [node.story.id], { step: d }); }
      else if (node.kind === 'change' && !node.change.archived) { await reorderChange(node.project, node.change, { step: d }); }
      else if (node.kind === 'group' && node.id) { await reorderGroup(node.project, node.id, { step: d }); }
    } catch (e) { fail(e); deps.reload(); }
    void ns;
  };
  reg('lazyspec.moveUp', step(-1));
  reg('lazyspec.moveDown', step(1));

  // Drag and drop: stories onto a change (moved) or onto a story (before it, in its change); changes onto a module.
  interface Dragged { kind: 'story' | 'change' | 'group'; root: string; dir: string; id: string }
  const dnd: vscode.TreeDragAndDropController<Node> = {
    dragMimeTypes: [PLAN_MIME],
    dropMimeTypes: [PLAN_MIME],
    handleDrag(source, data) {
      const items: Dragged[] = [];
      for (const n of source) {
        if (n.kind === 'story' && n.story.id) { items.push({ kind: 'story', root: n.project.root, dir: n.change.dir, id: n.story.id }); }
        else if (n.kind === 'change' && !n.change.archived) { items.push({ kind: 'change', root: n.project.root, dir: n.change.dir, id: '' }); }
        else if (n.kind === 'group' && n.id) { items.push({ kind: 'group', root: n.project.root, dir: '', id: n.id }); }
      }
      if (items.length && items.every(i => i.kind === items[0].kind && i.root === items[0].root && (i.kind !== 'story' || i.dir === items[0].dir))) { data.set(PLAN_MIME, new vscode.DataTransferItem(items)); }
    },
    async handleDrop(target, data) {
      const raw = data.get(PLAN_MIME)?.value as Dragged[] | undefined;
      if (!raw?.length || !target) { return; }
      const p = deps.projects().find(x => x.root === raw[0].root);
      if (!p || target.project.root !== p.root) { return; }
      try {
        if (raw[0].kind === 'story') {
          const from = p.changes.find(c => c.dir === raw[0].dir);
          const to = target.kind === 'change' ? target.change : target.kind === 'story' ? target.change : null;
          if (!from || !to || to.archived) { return; }
          if (to.dir === from.dir) {
            // Before the story dropped on (tasks.md's order); on the change itself: last.
            reorderStories(from, raw.map(r => r.id), { before: target.kind === 'story' ? target.story.id : null });
            return;
          }
          const nodes = raw.map(s => ({ kind: 'story', project: p, change: from, story: { id: s.id, title: s.id } as StoryNode['story'], n: 0 }) as StoryNode);
          await moveStories(nodes, to);
        } else if (raw[0].kind === 'group') {
          // A module before the one dropped on.
          if (target.kind === 'group' && target.id && target.id !== raw[0].id) { await reorderGroup(p, raw[0].id, { before: target.id }); }
        } else {
          const cs = raw.map(r => p.changes.find(c => c.dir === r.dir)).filter((c): c is Change => !!c);
          if (target.kind === 'group') {
            const move = cs.filter(c => c.group !== target.id);
            if (move.length) { await moveChanges(p, move, target.id); }
          } else if (target.kind === 'change' && cs.length === 1 && !target.change.archived && target.change.dir !== cs[0].dir) {
            // On another change: before it, in its module (the module first, when it is another).
            if (cs[0].group !== target.change.group) { setGroupOf(cs[0].dir, target.change.group); deps.reload(); }
            const q = deps.projects().find(x => x.root === p.root)!;
            const moved = q.changes.find(c => c.dir === cs[0].dir), tgt = q.changes.find(c => c.dir === target.change.dir);
            if (moved && tgt) { await reorderChange(q, moved, { before: tgt.name }); }
          }
        }
      } catch (e) { fail(e); deps.reload(); }
    },
  };
  return dnd;
}
