// What the extension does to a project's documents, checked against what LazySpec does: deleting items (the
// main specs through a change), editing them, the agent's prompts, out-of-date documents (the same
// .lazyspec-sync.json in each change as lazyspec.ps1 writes), undo against git, config.yaml. node --test out/test/

import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { Entry, Project, searchIndex } from '../src/model';
import {
  blockEnd, doneSyncPrompts, hunkSummary, itemBlock, newModifyChange, removeEntries, revisionPrompt, saveSyncSnapshot,
  savePrompt, setConfigBundle, setConfigValue, setInSync, setInSyncFromFile, setTaskText, syncPrompt, syncState, undoFile,
  undoHunk, undoRows, writeItemEdit, syncPromptMany, undoMany, changedSyncRecords, undoSyncRecord, setChangeGroup, addConfigGroup, revertPlan, git, syncRunChanges, StaleDoc,
} from '../src/ops';

const repo = path.resolve(__dirname, '..', '..', '..');
const demo = path.join(repo, 'examples', 'acme-portal');
const env = { PATH: '' } as NodeJS.ProcessEnv;

function copyDemo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-ops-'));
  fs.cpSync(demo, dir, { recursive: true, filter: (s: string) => !s.endsWith('.lazyspec-sync.json') }); // a run's notes in the demo aren't the demo's
  fs.rmSync(path.join(dir, '.lazyspec'), { recursive: true, force: true });
  return dir;
}
function load(dir: string) { return new Project(dir, env).load(); }
function entry(p: Project, kind: Entry['kind'], text: string): Entry {
  const e = searchIndex(p, false).find(x => x.kind === kind && x.text === text);
  assert.ok(e, `${kind} ${text}`);
  return e!;
}
const read = (f: string) => fs.readFileSync(f, 'utf8');

test('blocks: a task with the lines under it, a requirement, a scenario, a section', () => {
  const l = ['## 1. A', '- [ ] 1.1 One', '  more of it', '- [ ] 1.2 Two', '', '### Requirement: R', 'text', '#### Scenario: S', '- WHEN', '### Requirement: Q', '## Next', '```', '## not a heading', '```', '## Last'];
  assert.strictEqual(blockEnd(l, 1, 'task'), 3);
  assert.strictEqual(blockEnd(l, 5, 'req'), 9);
  assert.strictEqual(blockEnd(l, 7, 'scn'), 9);
  assert.strictEqual(blockEnd(l, 10, 'sec'), 14);
});

test('delete in a change: tasks and a delta spec\'s requirement taken out; a delta spec left empty deleted', () => {
  const dir = copyDemo();
  try {
    let p = load(dir);
    const tasks = path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'tasks.md');
    const report = removeEntries(p, [entry(p, 'task', '1.4 Nightly removal of unverified accounts'), entry(p, 'task', '3.2 Test the e-mail in the common mail clients')]);
    assert.strictEqual(report.length, 2);
    assert.ok(!read(tasks).includes('1.4 Nightly') && !read(tasks).includes('3.2 Test') && read(tasks).includes('1.3 Verification endpoint'));
    assert.ok(!/\n\n\n/.test(read(tasks).replace(/\r/g, '')), 'no two blank lines in a row');
    p = load(dir);
    const notif = path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'specs', 'notifications', 'spec.md');
    const r2 = removeEntries(p, [entry(p, 'req', 'Verification e-mail')]);
    assert.ok(!fs.existsSync(notif), 'its only requirement gone: the delta spec deleted');
    assert.ok(r2.some(x => x.includes('nothing left, deleted')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('delete in the main specs: a new change with REMOVED and MODIFIED (as LazySpec)', () => {
  const dir = copyDemo();
  try {
    const p = load(dir);
    const spec = path.join(dir, 'openspec', 'specs', 'user-accounts', 'spec.md');
    const before = read(spec);
    const report = removeEntries(p, [entry(p, 'req', 'Password reset'), entry(p, 'scn', 'Wrong password')]);
    assert.strictEqual(read(spec), before, 'the main spec itself untouched');
    const m = /the change (remove-from-specs-\d{8}(?:-\d+)?)/.exec(report.join('\n'));
    assert.ok(m, report.join('\n'));
    const delta = read(path.join(dir, 'openspec', 'changes', m![1], 'specs', 'user-accounts', 'spec.md'));
    assert.ok(delta.includes('## REMOVED Requirements') && delta.includes('### Requirement: Password reset') && delta.includes('**Reason**'));
    assert.ok(delta.includes('## MODIFIED Requirements') && delta.includes('### Requirement: Sign in') && delta.includes('Valid password') && !delta.includes('Wrong password'));
    assert.ok(fs.existsSync(path.join(dir, 'openspec', 'changes', m![1], 'proposal.md')));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('edit: an item\'s block; written back where it is; a task\'s text; a main spec through a change', () => {
  const dir = copyDemo();
  try {
    const p = load(dir);
    const e = entry(p, 'req', 'Self sign-up');
    const b = itemBlock(e)!;
    assert.strictEqual(b.lines[0], '### Requirement: Self sign-up');
    assert.ok(b.lines.some(l => l.includes('Address in use')) && !b.lines.some(l => l.includes('E-mail verification')));
    writeItemEdit(e.path, e.line, b.lines, ['### Requirement: Self sign-up', 'The system SHALL let a visitor sign up.']);
    assert.ok(read(e.path).includes('The system SHALL let a visitor sign up.') && read(e.path).includes('### Requirement: E-mail verification'));
    const t = entry(p, 'task', '2.1 Sign-up page');
    setTaskText(t.path, t.line, '2.1 Sign-up page with a password meter');
    assert.ok(read(t.path).includes('- [x] 2.1 Sign-up page with a password meter'));
    const p2 = load(dir);
    const { name, file } = newModifyChange(p2, entry(p2, 'scn', 'Reset link'));
    assert.ok(/^modify-specs-\d{8}/.test(name));
    assert.ok(read(file).startsWith('## MODIFIED Requirements\n\n### Requirement: Password reset'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the agent\'s prompt: each item, where it is, as it is now', () => {
  const p = load(demo);
  const s = revisionPrompt(p, [entry(p, 'task', '1.4 Nightly removal of unverified accounts')], 'change', 'Make it weekly');
  assert.ok(s.includes('> Make it weekly'));
  assert.ok(s.includes('- File: openspec/changes/01-add-user-signup/tasks.md (line 7)'));
  assert.ok(s.includes('```markdown\n- [ ] 1.4 Nightly removal of unverified accounts\n```'));
});

test('config.yaml: a value and a saved whole written, the rest of the file as it was', () => {
  const dir = copyDemo();
  try {
    const cfg = path.join(dir, 'openspec', 'config.yaml');
    const before = read(cfg);
    let p = load(dir);
    setConfigValue(p, 'agent', 'background');
    setConfigValue(p, 'agent', 'here');
    setConfigBundle(p, 'phase-two', 'Phase "two"', [], ['2']);
    p = load(dir);
    assert.strictEqual(p.config.values.agent, 'here');
    assert.deepStrictEqual(p.config.bundles.find(b => b.id === 'phase-two'), { id: 'phase-two', title: "Phase 'two'", changes: [], groups: ['2'] });
    assert.ok(read(cfg).includes('context: |'), 'the rest stays');
    setConfigBundle(p, 'phase-two', '', []);
    setConfigValue(load(dir), 'agent', 'x');
    assert.strictEqual(read(cfg).replace(/  agent: x\n/, ''), before, 'only its own lines');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('out of date: the baseline noted; a spec changed after the tasks; marked in sync; the prompt', () => {
  const dir = copyDemo();
  try {
    setConfigValue(load(dir), 'syncCheck', 'on');
    let p = load(dir);
    assert.strictEqual(syncState(p).size, 0, 'the first time: the baseline');
    const noted = path.join(dir, 'openspec', 'changes', '01-add-user-signup', '.lazyspec-sync.json');
    assert.ok(fs.existsSync(noted), 'in the change\'s folder (committed with it)');
    assert.ok(!fs.existsSync(path.join(dir, '.lazyspec', 'sync.json')), 'not the old per-person file');
    const kept = JSON.parse(read(noted));
    assert.strictEqual(kept.version, 1);
    assert.ok(Object.keys(kept.docs.tasks.up).every((k: string) => !k.startsWith('openspec/')), 'paths from the change\'s folder');
    assert.ok(read(noted).endsWith('}\n') && !read(noted).includes('\r'), 'LF, a newline at the end');
    const spec = path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'specs', 'user-accounts', 'spec.md');
    fs.writeFileSync(spec, read(spec).replace('at least 12', 'at least 14') + '\n### Requirement: Nickname\nThe system SHALL keep a nickname.\n');
    p = load(dir);
    const st = syncState(p).get('01-add-user-signup')!;
    assert.ok(st, 'out of date');
    const tasks = st.find(s => s.doc.id === 'tasks')!;
    assert.deepStrictEqual(tasks.diffs.map(d => `${d.mark} ${d.req}`).sort(), ['+ Nickname', '~ Self sign-up']);
    assert.ok(syncPrompt(p, p.changes.find(c => c.name === '01-add-user-signup')!, st).includes('requirement "Nickname" added'));
    setInSync(p, p.changes.find(c => c.name === '01-add-user-signup')!);
    assert.strictEqual(syncState(load(dir)).size, 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('out of date: the same .lazyspec-sync.json as lazyspec.ps1, byte for byte (its baseline: in sync here)', { skip: process.platform !== 'win32' && !fs.existsSync('/usr/local/bin/pwsh') && !fs.existsSync('/opt/homebrew/bin/pwsh') }, () => {
  const dir = copyDemo();
  const mine = copyDemo();
  try {
    for (const d of [dir, mine]) {
      setConfigValue(load(d), 'syncCheck', 'on');
      // user-accounts/ and user-accounts-audit/: Windows PowerShell 5.1's Sort-Object put the second first.
      const audit = path.join(d, 'openspec', 'changes', '01-add-user-signup', 'specs', 'user-accounts-audit');
      fs.mkdirSync(audit, { recursive: true });
      fs.writeFileSync(path.join(audit, 'spec.md'), '## ADDED Requirements\n\n### Requirement: Audit "sign-up"\nThe system SHALL log each sign-up\tand its IP.\n\n#### Scenario: Logged\n- **WHEN** a customer signs up\n- **THEN** it is logged\n');
    }
    const ps = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
    const frames = path.join(dir, 'frames.txt');
    cp.execFileSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'tools', 'lazyspec', 'lazyspec.ps1'), '-Root', dir, '-Keys', 'snap', '-Frames', frames], { stdio: 'ignore', timeout: 120000 });
    const rel = path.join('openspec', 'changes', '01-add-user-signup', '.lazyspec-sync.json');
    const written = read(path.join(dir, rel));
    assert.ok(written.includes('"tasks"'), 'LazySpec noted the baseline');
    assert.strictEqual(syncState(load(dir)).size, 0, 'the extension reads it as in sync');
    assert.strictEqual(read(path.join(dir, rel)), written, 'and has nothing to add to it');
    syncState(load(mine));
    assert.strictEqual(read(path.join(mine, rel)), written, 'the extension writes the same bytes as LazySpec');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(mine, { recursive: true, force: true }); }
});

test('out of date: lazyspec.ps1 keeps the same record when a document is edited while a spec changed', { skip: process.platform !== 'win32' && !fs.existsSync('/usr/local/bin/pwsh') && !fs.existsSync('/opt/homebrew/bin/pwsh') }, () => {
  const dir = copyDemo();
  const mine = copyDemo();
  try {
    const ch = path.join('openspec', 'changes', '01-add-user-signup');
    for (const d of [dir, mine]) { setConfigValue(load(d), 'syncCheck', 'on'); syncState(load(d)); }
    for (const d of [dir, mine]) {
      fs.appendFileSync(path.join(d, ch, 'specs', 'user-accounts', 'spec.md'), '\n### Requirement: Nickname\nThe system SHALL keep a nickname.\n');
      fs.appendFileSync(path.join(d, ch, 'tasks.md'), '\n- [ ] 9.9 Extra\n');
    }
    const rel = path.join(ch, '.lazyspec-sync.json');
    const before = read(path.join(dir, rel));
    const ps = process.platform === 'win32' ? 'powershell.exe' : 'pwsh';
    cp.execFileSync(ps, ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'tools', 'lazyspec', 'lazyspec.ps1'), '-Root', dir, '-Keys', 'snap', '-Frames', path.join(dir, 'frames.txt')], { stdio: 'ignore', timeout: 120000 });
    assert.ok(syncState(load(mine)).get('01-add-user-signup')?.some(s => s.doc.id === 'tasks'), 'the extension: still out of date');
    // The edited spec itself is re-baselined (nothing upstream of it moved); the tasks keep what they were written from.
    assert.strictEqual(read(path.join(mine, rel)), read(path.join(dir, rel)), 'the same bytes as LazySpec');
    assert.strictEqual(JSON.parse(read(path.join(dir, rel))).docs.tasks.up['specs/user-accounts/spec.md'], JSON.parse(before).docs.tasks.up['specs/user-accounts/spec.md'], 'the tasks baseline kept');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(mine, { recursive: true, force: true }); }
});

test('out of date: a teammate\'s marks come with the change (pulled); the old .lazyspec/sync.json carried over', () => {
  const ivan = copyDemo();
  const me = copyDemo();
  const ch = path.join('openspec', 'changes', '01-add-user-signup');
  const spec = path.join(ch, 'specs', 'user-accounts', 'spec.md');
  const nickname = '\n### Requirement: Nickname\nThe system SHALL keep a nickname.\n';
  try {
    for (const d of [ivan, me]) { setConfigValue(load(d), 'syncCheck', 'on'); syncState(load(d)); }
    // He changes a spec and marks the change as in sync; I pull both files.
    fs.appendFileSync(path.join(ivan, spec), nickname);
    let p = load(ivan);
    assert.ok(syncState(p).get('01-add-user-signup'), 'out of date for him');
    setInSync(p, p.changes.find(c => c.name === '01-add-user-signup')!);
    for (const f of [spec, path.join(ch, '.lazyspec-sync.json')]) { fs.copyFileSync(path.join(ivan, f), path.join(me, f)); }
    assert.strictEqual(syncState(load(me)).size, 0, 'in sync for me too');
  } finally { fs.rmSync(ivan, { recursive: true, force: true }); fs.rmSync(me, { recursive: true, force: true }); }
  // Before 0.9.0: no file in the change, the old one in .lazyspec - what it noted is kept (still out of date).
  const old = copyDemo();
  try {
    setConfigValue(load(old), 'syncCheck', 'on');
    syncState(load(old));
    const file = path.join(old, ch, '.lazyspec-sync.json');
    const rec = JSON.parse(read(file));
    const base = ch.split(path.sep).join('/');
    const up: Record<string, unknown> = {};
    for (const [k, h] of Object.entries(rec.docs.tasks.up as Record<string, string>)) { up[`${base}/${k}`] = { hash: h, reqs: rec.texts[h] || {} }; }
    fs.mkdirSync(path.join(old, '.lazyspec'), { recursive: true });
    fs.writeFileSync(path.join(old, '.lazyspec', 'sync.json'), JSON.stringify({ '01-add-user-signup': { tasks: { self: rec.docs.tasks.self, up } } }));
    fs.rmSync(file);
    fs.appendFileSync(path.join(old, spec), nickname);
    const p = load(old);
    assert.ok(syncState(p).get('01-add-user-signup')?.some(s => s.doc.id === 'tasks'), 'the old note still shows it out of date');
    assert.ok(fs.existsSync(file), 'and is carried into the change\'s file');
  } finally { fs.rmSync(old, { recursive: true, force: true }); }
});

test('the agent\'s sync: marked against the prompt\'s snapshot - left unchanged: in sync; its own edits: no; a spec edited meanwhile: shows', () => {
  const dir = copyDemo();
  const ch = path.join(dir, 'openspec', 'changes', '01-add-user-signup');
  const add = (f: string, t: string) => fs.appendFileSync(path.join(ch, f), `\n${t}\n`);
  const sync = (p: Project) => {
    const c = p.changes.find(x => x.name === '01-add-user-signup')!;
    const docs = syncState(p).get(c.name)!;
    const rel = savePrompt(p, 'sync-01-add-user-signup', syncPrompt(p, c, docs));
    return { file: saveSyncSnapshot(p, c, docs, rel), docs };
  };
  try {
    setConfigValue(load(dir), 'syncCheck', 'on');
    syncState(load(dir));
    // The proposal changed: the design and the delta specs out of date. The agent updates the design only.
    add('proposal.md', 'A late note.');
    let p = load(dir);
    let s = sync(p);
    assert.deepStrictEqual(s.docs.map(d => d.doc.id).sort(), ['design', 'specs']);
    const snap = JSON.parse(read(s.file));
    assert.deepStrictEqual(snap.asked.sort(), ['openspec/changes/01-add-user-signup/design.md', 'openspec/changes/01-add-user-signup/specs/notifications/spec.md', 'openspec/changes/01-add-user-signup/specs/user-accounts/spec.md']);
    add('design.md', 'Updated by the agent.');
    assert.strictEqual(setInSyncFromFile(p, s.file), '01-add-user-signup');
    assert.strictEqual(syncState(load(dir)).size, 0, 'in sync: the specs it left, and the tasks (written from the design it updated)');
    assert.ok(!fs.existsSync(s.file), 'the snapshot used up');
    // A requirement added: the tasks out of date. The agent updates them; meanwhile another requirement.
    add('specs/user-accounts/spec.md', '### Requirement: Nickname\nThe system SHALL keep a nickname.\n\n#### Scenario: Set\n- **WHEN** set\n- **THEN** kept');
    p = load(dir);
    s = sync(p);
    add('tasks.md', '- [ ] 3.3 Updated by the agent');
    add('specs/user-accounts/spec.md', '### Requirement: Avatar\nThe system SHALL keep an avatar.\n\n#### Scenario: Set\n- **WHEN** set\n- **THEN** kept');
    setInSyncFromFile(p, s.file);
    const st = syncState(load(dir)).get('01-add-user-signup')!;
    assert.deepStrictEqual(st.flatMap(x => x.diffs.map(d => `${x.doc.id} ${d.mark} ${d.req}`)), ['tasks + Avatar'], 'out of date for the later edit only');
    // A prompt saved for later: offered once a document it names changed (and the change is still out of date).
    setInSync(load(dir), load(dir).changes.find(x => x.name === '01-add-user-signup')!);
    add('proposal.md', 'Another note.');
    p = load(dir);
    s = sync(p);
    assert.deepStrictEqual(doneSyncPrompts(load(dir), syncState(load(dir))), [], 'nothing done yet: not offered');
    add('design.md', 'Updated outside.');
    p = load(dir);
    assert.deepStrictEqual(doneSyncPrompts(p, syncState(p)), [s.file], 'the design updated, the specs left: offered');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the agent\'s sync: a snapshot the extension saved is LazySpec\'s too (it offers it, marks it)', { skip: process.platform !== 'win32' }, () => {
  const dir = copyDemo();
  const ch = path.join(dir, 'openspec', 'changes', '01-add-user-signup');
  try {
    setConfigValue(load(dir), 'syncCheck', 'on');
    syncState(load(dir));
    fs.appendFileSync(path.join(ch, 'proposal.md'), '\nA late note.\n');
    const p = load(dir);
    const c = p.changes.find(x => x.name === '01-add-user-signup')!;
    const docs = syncState(p).get(c.name)!;
    const file = saveSyncSnapshot(p, c, docs, savePrompt(p, 'sync-01-add-user-signup', syncPrompt(p, c, docs)));
    fs.appendFileSync(path.join(ch, 'design.md'), '\nUpdated outside.\n');
    const frames = path.join(dir, 'frames.txt');
    cp.execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(repo, 'tools', 'lazyspec', 'lazyspec.ps1'), '-Root', dir, '-Width', '130', '-Keys', 'snap,y,snap', '-Frames', frames], { stdio: 'ignore', timeout: 120000 });
    const f = read(frames);
    assert.ok(f.includes('its documents changed since the saved sync prompt'), 'LazySpec offered it');
    assert.ok(f.includes('marked as in sync'), 'y: marked');
    assert.ok(!fs.existsSync(file));
    assert.strictEqual(syncState(load(dir)).size, 0, 'in sync for the extension too');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('several out-of-date changes in one prompt: each one\'s part, a snapshot each', () => {
  const dir = copyDemo();
  try {
    setConfigValue(load(dir), 'syncCheck', 'on');
    syncState(load(dir));
    for (const c of ['01-add-user-signup', '03-add-order-history']) { fs.appendFileSync(path.join(dir, 'openspec', 'changes', c, 'proposal.md'), '\nA late note.\n'); }
    const p = load(dir);
    const st = syncState(p);
    const items = ['01-add-user-signup', '03-add-order-history'].map(n => ({ change: p.changes.find(c => c.name === n)!, stale: st.get(n)! }));
    assert.ok(items.every(i => i.stale?.length));
    const prompt = syncPromptMany(p, items);
    assert.ok(prompt.startsWith('# LazySpec: bring documents of 2 changes up to date') && prompt.includes('openspec validate 01-add-user-signup') && prompt.includes('openspec validate 03-add-order-history'));
    const rel = savePrompt(p, 'sync-2-changes', prompt);
    const files = items.map(i => saveSyncSnapshot(p, i.change, i.stale, rel, true));
    assert.deepStrictEqual(files.map(f => path.basename(f).replace(/^\d{8}-\d{6}-/, '')), ['sync-2-changes.01-add-user-signup.sync.json', 'sync-2-changes.03-add-order-history.sync.json']);
    for (const f of files) { setInSyncFromFile(p, f); }
    assert.strictEqual(syncState(load(dir)).size, 0, 'both marked');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('undo: the files changed since the commit, a piece undone, a new file deleted, a file put back', () => {
  const dir = copyDemo();
  const g = (...a: string[]) => cp.execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: dir, stdio: 'ignore' });
  try {
    g('init', '-q'); g('add', '-A'); g('commit', '-q', '-m', 'start');
    const tasks = path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'tasks.md');
    const original = read(tasks);
    const p = load(dir);
    removeEntries(p, [entry(p, 'task', '1.4 Nightly removal of unverified accounts'), entry(p, 'task', '3.2 Test the e-mail in the common mail clients')]);
    fs.writeFileSync(path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'notes.md'), '# Notes\n');
    let rows = undoRows(dir)!;
    const f = rows.find(r => r.rel.endsWith('tasks.md'))!;
    assert.strictEqual(f.kind, 'changed');
    assert.strictEqual(f.hunks.length, 2);
    assert.deepStrictEqual(f.hunks.map(h => hunkSummary(h).text), ['1.4 Nightly removal of unverified accounts', '3.2 Test the e-mail in the common mail clients']);
    assert.ok(rows.some(r => r.kind === 'new' && r.rel.endsWith('notes.md')));
    undoHunk(dir, f.hunks[1]);
    assert.ok(read(tasks).includes('3.2 Test the e-mail') && !read(tasks).includes('1.4 Nightly'));
    rows = undoRows(dir)!;
    undoFile(dir, rows.find(r => r.kind === 'new')!);
    undoFile(dir, rows.find(r => r.rel.endsWith('tasks.md'))!);
    assert.strictEqual(read(tasks).replace(/\r/g, ''), original.replace(/\r/g, ''), 'as committed (its line ends as git checks it out)');
    assert.deepStrictEqual(undoRows(dir), []);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('undo several, undo all, and a change\'s out-of-date record back with it', () => {
  const dir = copyDemo();
  const g = (...a: string[]) => cp.execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: dir, stdio: 'ignore' });
  try {
    const change = path.join(dir, 'openspec', 'changes', '01-add-user-signup');
    setInSync(load(dir), load(dir).changes.find(c => c.name === '01-add-user-signup')!);
    g('init', '-q'); g('add', '-A'); g('commit', '-q', '-m', 'start');
    const tasks = path.join(change, 'tasks.md');
    const record = path.join(change, '.lazyspec-sync.json');
    const original = read(tasks).replace(/\r/g, '');
    const recorded = read(record);
    // Two pieces of one file, and a new file; the change marked as in sync again (its record changes).
    let p = load(dir);
    removeEntries(p, [entry(p, 'task', '1.4 Nightly removal of unverified accounts'), entry(p, 'task', '3.2 Test the e-mail in the common mail clients')]);
    fs.writeFileSync(path.join(change, 'notes.md'), '# Notes\n');
    fs.writeFileSync(record, recorded.replace(/"self": "[0-9A-F]+"/, '"self": "0000000000000000"'));
    let rows = undoRows(dir)!;
    assert.ok(!rows.some(r => r.rel.endsWith('.lazyspec-sync.json')), 'the record is not in the list');
    assert.deepStrictEqual(changedSyncRecords(dir, rows.map(r => r.rel)), ['openspec/changes/01-add-user-signup/.lazyspec-sync.json']);
    assert.deepStrictEqual(changedSyncRecords(dir, ['openspec/specs/user-accounts/spec.md']), [], 'not for a file outside the change');
    // Both pieces at once (bottom up), the new file with them.
    const f = rows.find(r => r.rel.endsWith('tasks.md'))!;
    assert.deepStrictEqual(undoMany(dir, rows.filter(r => r.kind === 'new'), f.hunks), []);
    assert.strictEqual(read(tasks).replace(/\r/g, ''), original, 'both pieces undone');
    assert.ok(!fs.existsSync(path.join(change, 'notes.md')), 'the new file deleted');
    undoSyncRecord(dir, 'openspec/changes/01-add-user-signup/.lazyspec-sync.json');
    assert.strictEqual(read(record).replace(/\r/g, ''), recorded.replace(/\r/g, ''), 'the record as committed (its line ends as git checks it out)');
    assert.deepStrictEqual(changedSyncRecords(dir), []);
    // Undo all: every file back, a new change (folder and record) gone.
    p = load(dir);
    removeEntries(p, [entry(p, 'task', '1.4 Nightly removal of unverified accounts')]);
    fs.mkdirSync(path.join(dir, 'openspec', 'changes', '04-new'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'openspec', 'changes', '04-new', 'proposal.md'), '# Proposal: New\n');
    fs.writeFileSync(path.join(dir, 'openspec', 'changes', '04-new', '.lazyspec-sync.json'), '{}');
    rows = undoRows(dir)!;
    assert.deepStrictEqual(undoMany(dir, rows, []), []);
    for (const r of changedSyncRecords(dir)) { undoSyncRecord(dir, r); }
    assert.deepStrictEqual(undoRows(dir), []);
    assert.ok(!fs.existsSync(path.join(dir, 'openspec', 'changes', '04-new')), 'the new change gone');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('undo in a project below its repository\'s top (apps/portal): its pieces found and undone', () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-mono-'));
  const g = (...a: string[]) => cp.execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...a], { cwd: top, stdio: 'ignore' });
  try {
    const dir = path.join(top, 'apps', 'portal');
    fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(demo, dir, { recursive: true, filter: (s: string) => !s.endsWith('.lazyspec-sync.json') });
    g('init', '-q'); g('add', '-A'); g('commit', '-q', '-m', 'start');
    const tasks = path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'tasks.md');
    const original = read(tasks).replace(/\r/g, '');
    const p = load(dir);
    removeEntries(p, [entry(p, 'task', '1.4 Nightly removal of unverified accounts')]);
    const rows = undoRows(dir)!;
    const f = rows.find(r => r.rel.endsWith('tasks.md'))!;
    assert.strictEqual(f.rel, 'openspec/changes/01-add-user-signup/tasks.md', 'from the project\'s folder, not the repository\'s top');
    assert.strictEqual(f.hunks.length, 1, 'its piece found');
    undoHunk(dir, f.hunks[0]);
    assert.strictEqual(read(tasks).replace(/\r/g, ''), original);
    assert.deepStrictEqual(undoRows(dir), []);
  } finally { fs.rmSync(top, { recursive: true, force: true }); }
});

test('a new change: its group in .openspec.yaml (kept when there); the schemas to choose from', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-new-'));
  try {
    const change = path.join(dir, 'openspec', 'changes', 'add-x');
    fs.mkdirSync(change, { recursive: true });
    fs.writeFileSync(path.join(change, '.openspec.yaml'), 'schema: tiny\ncreated: 2026-12-04\n');
    setChangeGroup(change, '2');
    assert.strictEqual(fs.readFileSync(path.join(change, '.openspec.yaml'), 'utf8'), 'schema: tiny\ncreated: 2026-12-04\nx-group: 2\n');
    setChangeGroup(change, '3');
    assert.match(fs.readFileSync(path.join(change, '.openspec.yaml'), 'utf8'), /x-group: 2\n$/);
    fs.mkdirSync(path.join(dir, 'openspec', 'schemas', 'tiny'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'openspec', 'schemas', 'tiny', 'schema.yaml'), 'name: tiny\nartifacts:\n  - id: proposal\n    generates: proposal.md\n');
    fs.writeFileSync(path.join(dir, 'openspec', 'config.yaml'), 'schema: tiny\n');
    assert.deepStrictEqual(new Project(dir, env).load().schemaNames(), ['tiny', 'spec-driven']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a new group from New Change: at the end of config.yaml groups:, the next number; a list made when there is none', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-group-'));
  try {
    fs.mkdirSync(path.join(dir, 'openspec'), { recursive: true });
    const cfg = path.join(dir, 'openspec', 'config.yaml');
    fs.writeFileSync(cfg, 'schema: spec-driven\n\ngroupLabel: "Modul"\ngroups:\n  - id: 1\n    name: "Osnova"\n    requires: []\n  - id: 2\n    name: "Upiti"\n    description: "Upiti online"\n    requires: [1]\n\nlazyspec:\n  name: Test\n');
    const p = new Project(dir, env).load();
    assert.strictEqual(addConfigGroup(p, 'Revolut "plaćanje"', 'Plaćanje karticom\npreko Revoluta', ['1', '2']), '3');
    const g = new Project(dir, env).load().config.groups;
    assert.deepStrictEqual(g.map(x => [x.id, x.name, x.description, x.requires.join(',')]),
      [['1', 'Osnova', '', ''], ['2', 'Upiti', 'Upiti online', '1'], ['3', 'Revolut "plaćanje"', 'Plaćanje karticom preko Revoluta', '1,2']]);
    assert.match(fs.readFileSync(cfg, 'utf8'), /requires: \[1, 2\]\n\nlazyspec:\n  name: Test\n$/, 'the rest of the file as it was');
    fs.writeFileSync(cfg, 'schema: spec-driven\n');
    assert.strictEqual(addConfigGroup(new Project(dir, env).load(), 'Launch'), 'launch');
    assert.deepStrictEqual(new Project(dir, env).load().config.groups.map(x => [x.id, x.name]), [['launch', 'Launch']]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('revert: what the documents were written from put back - requirement by requirement, or as committed', () => {
  const dir = copyDemo();
  try {
    setConfigValue(load(dir), 'syncCheck', 'on');
    assert.strictEqual(syncState(load(dir)).size, 0, 'the baseline');
    const spec = path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'specs', 'user-accounts', 'spec.md');
    const original = read(spec);
    const change = (p: Project) => p.changes.find(c => c.name === '01-add-user-signup')!;
    // A requirement changed and one added: put back requirement by requirement (no git here).
    fs.writeFileSync(spec, original.replace('at least 12', 'at least 14').trimEnd() + '\n\n### Requirement: Nickname\nThe system SHALL keep a nickname.\n');
    let p = load(dir);
    assert.ok(syncState(p).get('01-add-user-signup'), 'out of date');
    let plan = revertPlan(p, change(p));
    assert.deepStrictEqual(plan.files.map(f => [f.rel, f.how]), [['openspec/changes/01-add-user-signup/specs/user-accounts/spec.md', 'requirements']]);
    assert.strictEqual(plan.files[0].then.replace(/\r/g, ''), original.replace(/\r/g, ''));
    // Text outside the requirements changed: only a commit can give it back.
    fs.writeFileSync(spec, original.replace(/^(#[^\n]*\n)/, '$1\nA note.\n'));
    p = load(dir);
    plan = revertPlan(p, change(p));
    assert.strictEqual(plan.files.length, 0);
    assert.match(plan.cannot[0], /outside its requirements/);
    // One document already rewritten for the edit (its baseline the new text), another not: no revert, an update.
    // (the proposal: the delta specs and the design are both written from it)
    const proposal = path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'proposal.md');
    const design = path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'design.md');
    const proposalText = read(proposal), designText = read(design);
    fs.writeFileSync(spec, original);
    syncState(load(dir));
    fs.writeFileSync(proposal, proposalText.replace('24 hours', '48 hours'));
    fs.writeFileSync(design, designText + '\nUnverified accounts go after 48 hours.\n');
    // The agent rewrote the design only (its snapshot, taken before): it follows the proposal as it is now.
    p = load(dir);
    const stDocs = syncState(p).get('01-add-user-signup')!;
    const snapFile = saveSyncSnapshot(p, change(p), stDocs.filter(s => s.doc.id === 'design'), savePrompt(p, 'sync-x', 'x'));
    const snapJson = JSON.parse(read(snapFile));
    snapJson.docs = { design: snapJson.docs.design };
    fs.writeFileSync(snapFile, JSON.stringify(snapJson));
    setInSyncFromFile(p, snapFile);
    p = load(dir);
    plan = revertPlan(p, change(p));
    assert.strictEqual(plan.files.length, 0, 'not reverted');
    assert.match(plan.cannot.join(' '), /Design already follows it as it is now/);
    fs.writeFileSync(proposal, proposalText);
    fs.writeFileSync(design, designText);
    syncState(load(dir));
    if (git(dir, ['init', '-q']).code === 0) {
      git(dir, ['add', '-A']);
      git(dir, ['-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '-m', 'base']);
      fs.writeFileSync(spec, original.replace(/^(#[^\n]*\n)/, '$1\nA note.\n'));
      p = load(dir);
      plan = revertPlan(p, change(p));
      assert.deepStrictEqual(plan.files.map(f => f.how), ['commit']);
      assert.strictEqual(plan.files[0].then.replace(/\r/g, ''), original.replace(/\r/g, ''));
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('out of date: a document edited while a spec changed stays out of date; edited alone it is re-baselined; marked in sync after', () => {
  const dir = copyDemo();
  const ch = path.join(dir, 'openspec', 'changes', '01-add-user-signup');
  const name = '01-add-user-signup';
  try {
    setConfigValue(load(dir), 'syncCheck', 'on');
    syncState(load(dir));
    // Edited alone: nothing upstream moved, so it is the new baseline.
    fs.appendFileSync(path.join(ch, 'tasks.md'), '\n- [ ] 9.9 Extra\n');
    assert.strictEqual(syncState(load(dir)).size, 0, 'edited alone: in sync');
    // A spec changes, then the tasks are edited: still out of date, the diffs kept.
    fs.appendFileSync(path.join(ch, 'specs', 'user-accounts', 'spec.md'), '\n### Requirement: Nickname\nThe system SHALL keep a nickname.\n');
    assert.ok(syncState(load(dir)).get(name)?.some(s => s.doc.id === 'tasks'), 'spec changed: out of date');
    fs.appendFileSync(path.join(ch, 'tasks.md'), '\n- [ ] 9.10 More\n');
    const st = syncState(load(dir)).get(name)!;
    const tasks = st?.find(s => s.doc.id === 'tasks');
    assert.ok(tasks, 'edited while the spec moved: still out of date');
    assert.ok(tasks!.diffs.some(d => d.mark === '+' && d.req === 'Nickname'), 'the upstream diff still shows');
    const p = load(dir);
    setInSync(p, p.changes.find(c => c.name === name)!);
    assert.strictEqual(syncState(load(dir)).size, 0, 'marked in sync: in sync');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sync prompt: a requirement block shared by two documents is printed once, the second refers to it', () => {
  const dir = copyDemo();
  try {
    setConfigValue(load(dir), 'syncCheck', 'on');
    syncState(load(dir));
    fs.appendFileSync(path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'specs', 'user-accounts', 'spec.md'), '\n### Requirement: Nickname\nThe system SHALL keep a nickname.\n');
    const p = load(dir);
    const c = p.changes.find(x => x.name === '01-add-user-signup')!;
    const docs = syncState(p).get(c.name)!;
    const tasks = docs.find(d => d.doc.id === 'tasks')!;
    const other = c.docs.find(d => d.id === 'design')!;
    const two = [tasks, { ...tasks, doc: other }]; // two documents written from the same spec, the same baseline
    const s = syncPrompt(p, c, two);
    assert.strictEqual(s.split('The system SHALL keep a nickname.').length - 1, 1, 'the text once');
    assert.ok(s.includes('Nickname (') && s.includes('): see Nickname above'), 'the second refers to it');
    assert.strictEqual(s.split('requirement "Nickname" added').length - 1, two.length, 'every document keeps its list line');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('sync prompt: documents with different baselines for one requirement each get their own Before', () => {
  const dir = copyDemo();
  try {
    setConfigValue(load(dir), 'syncCheck', 'on');
    syncState(load(dir));
    fs.appendFileSync(path.join(dir, 'openspec', 'changes', '01-add-user-signup', 'specs', 'user-accounts', 'spec.md'), '\n### Requirement: Nickname\nThe system SHALL keep a nickname.\n');
    const p = load(dir);
    const c = p.changes.find(x => x.name === '01-add-user-signup')!;
    const tasks = syncState(p).get(c.name)!.find(d => d.doc.id === 'tasks')!;
    const other = c.docs.find(d => d.id === 'design')!;
    // The design was written from an older version of the requirement than the tasks.
    const older: StaleDoc = { doc: other, diffs: tasks.diffs.map(d => ({ ...d, mark: '~' as const, old: 'The system SHALL keep a nick.' })) };
    const s = syncPrompt(p, c, [tasks, older]);
    assert.ok(!s.includes('): see Nickname above'), 'no reference: the Before differs');
    assert.ok(s.includes('The system SHALL keep a nick.') && s.includes('The system SHALL keep a nickname.'), 'both texts shown');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('revert: a document edited by hand while its spec moved is flagged', () => {
  const dir = copyDemo();
  try {
    setConfigValue(load(dir), 'syncCheck', 'on');
    syncState(load(dir));
    const ch = path.join(dir, 'openspec', 'changes', '01-add-user-signup');
    fs.appendFileSync(path.join(ch, 'specs', 'user-accounts', 'spec.md'), '\n### Requirement: Nickname\nThe system SHALL keep a nickname.\n');
    let p = load(dir);
    assert.ok(revertPlan(p, p.changes.find(c => c.name === '01-add-user-signup')!).check.length === 0, 'not edited: no flag');
    fs.appendFileSync(path.join(ch, 'tasks.md'), '\n- [ ] 9.9 Extra\n');
    p = load(dir);
    const plan = revertPlan(p, p.changes.find(c => c.name === '01-add-user-signup')!);
    assert.ok(plan.check.some(x => /Tasks edited since/.test(x)), plan.check.join(' | '));
    assert.ok(!plan.cannot.some(x => /edited since/.test(x)), 'not under Not reverted');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
