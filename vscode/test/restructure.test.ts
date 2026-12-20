// Moving, renaming and adding stories, changes and modules (src/restructure.ts): a story's pieces stay together.
import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { test } from 'node:test';
import { Project } from '../src/model';
import { renameConfigGroup } from '../src/ops';
import * as rs from '../src/restructure';
import { changeStories, storyIssues } from '../src/stories';
import { storyFiles } from '../src/links-stories';

const env = { PATH: '' } as NodeJS.ProcessEnv;
function project(): { root: string; os: string; a: string } {
  const src = path.resolve(__dirname, '..', '..', 'test', 'fixtures', 'stories');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-rs-'));
  fs.cpSync(src, root, { recursive: true });
  const o = path.join(root, 'openspec');
  return { root, os: o, a: path.join(o, 'changes', 'agency-booking') };
}
const ids = (dir: string) => { const p = new Project(path.dirname(path.dirname(path.dirname(dir))), env).load(); const c = p.changes.find(x => x.dir === dir)!; return changeStories(storyFiles(c)).map(s => s.id); };
const read = (f: string) => fs.readFileSync(f, 'utf8');

test('move a story: its requirement, task group and both design blocks go together, to a new change', () => {
  const { os: o, a } = project();
  const b = rs.createChange(o, 'owner-decisions', 'stories', '2', 'Owner decisions');
  rs.moveStory(a, b, 'AGE-R-03');
  assert.deepStrictEqual(ids(a), ['AGE-R-01']);
  assert.deepStrictEqual(ids(b), ['AGE-R-03']);
  const spec = read(path.join(b, 'specs', 'agency-access', 'spec.md'));
  assert.match(spec, /^## Purpose\nAgencije rezerviraju brodove vlasnika\.\n\n## ADDED Requirements\n\n### Requirement: AGE-R-03 Upit i odluka vlasnika/);
  assert.match(read(path.join(b, 'tasks.md')), /## 1\. Upit i odluka vlasnika \(AGE-R-03\)\n- \[ \] 1\.1 AGE-T-20/);   // numbered again
  const d = read(path.join(b, 'design.md'));
  assert.ok(d.indexOf('## Justification') < d.indexOf('## Stories'), d);
  assert.match(d, /### AGE-R-03 Upit i odluka vlasnika\n- \*\*Origin:\*\*/);
  assert.match(d, /Technical not included:\*\* none\n- \*\*Routes:\*\*/);
  // The source has nothing of it left, and still follows the rules for what it has.
  assert.ok(!/AGE-R-03/.test([read(path.join(a, 'specs', 'agency-access', 'spec.md')), read(path.join(a, 'tasks.md')), read(path.join(a, 'design.md'))].join('')));
  assert.deepStrictEqual(storyIssues({ dir: a, specs: [path.join(a, 'specs', 'agency-access', 'spec.md')], tasks: path.join(a, 'tasks.md'), design: path.join(a, 'design.md'), brief: '' }).filter(x => !/Justification|Technical|effort/.test(x)), []);
  // The other way, into a change that has the capability, the groups and the sections: appended, numbered on.
  rs.moveStory(b, a, 'AGE-R-03');
  assert.deepStrictEqual(ids(a), ['AGE-R-01', 'AGE-R-03']);
  assert.match(read(path.join(a, 'tasks.md')), /## 2\. Upit i odluka vlasnika \(AGE-R-03\)\n- \[ \] 2\.1 /);
  assert.ok(!fs.existsSync(path.join(b, 'specs')), 'a spec without a requirement is gone');
  assert.throws(() => { rs.moveStory(a, a, 'AGE-R-03'); rs.moveStory(a, rs.createChange(o, 'x', 'stories', '', 'X'), 'AGE-R-99'); }, /not in/);
});

test('move a story that is there already: refused, nothing written', () => {
  const { os: o, a } = project();
  const b = rs.createChange(o, 'copy', 'stories', '', 'Copy');
  fs.cpSync(path.join(a, 'specs'), path.join(b, 'specs'), { recursive: true });
  const before = read(path.join(a, 'specs', 'agency-access', 'spec.md'));
  assert.throws(() => rs.moveStory(a, b, 'AGE-R-03'), /already/);
  assert.strictEqual(read(path.join(a, 'specs', 'agency-access', 'spec.md')), before);
});

test('reorder stories: the task group before another, numbered again', () => {
  const { a } = project();
  rs.reorderStory(a, 'AGE-R-03', 'AGE-R-01');
  assert.deepStrictEqual(ids(a), ['AGE-R-03', 'AGE-R-01']);
  assert.match(read(path.join(a, 'tasks.md')), /## 1\. Upit i odluka vlasnika \(AGE-R-03\)\n- \[ \] 1\.1 AGE-T-20[^\n]*\n\n## 2\. Agencije \(AGE-R-01\)\n- \[ \] 2\.1 AGE-T-10/);
  rs.reorderStory(a, 'AGE-R-03', null);
  assert.deepStrictEqual(ids(a), ['AGE-R-01', 'AGE-R-03']);
});

test('rename a story: the title in the requirement, the task group and both design blocks; the id stays', () => {
  const { a } = project();
  rs.renameStory(a, 'AGE-R-01', 'Popis agencija');
  assert.match(read(path.join(a, 'specs', 'agency-access', 'spec.md')), /### Requirement: AGE-R-01 Popis agencija\n\*\*Story\*\*/);
  assert.match(read(path.join(a, 'tasks.md')), /## 1\. Popis agencija \(AGE-R-01\)\n/);
  assert.strictEqual((read(path.join(a, 'design.md')).match(/### AGE-R-01 Popis agencija/g) || []).length, 2);
  assert.deepStrictEqual(ids(a), ['AGE-R-01', 'AGE-R-03']);
});

test('a new story: the next ids of the whole project, every piece where the rules want it', () => {
  const { os: o, a } = project();
  assert.strictEqual(rs.storyKeyOf(a), 'AGE');
  const r = rs.addStory(a, o, { cap: 'agency-access', title: 'Otkazivanje upita', key: 'AGE', priority: 'P2', paragraph: 'Agencija otkaže upit.', hr: true });
  assert.strictEqual(r.id, 'AGE-R-06');   // AGE-R-05 is named in design.md (not included): the next after the highest named
  assert.deepStrictEqual(ids(a), ['AGE-R-01', 'AGE-R-03', 'AGE-R-06']);
  assert.match(read(path.join(a, 'tasks.md')), /## 3\. Otkazivanje upita \(AGE-R-06\)\n- \[ \] 3\.1 AGE-T-21 /);
  assert.ok(read(r.file).split('\n')[r.line - 1].startsWith('### Requirement: AGE-R-06'));
  const p = new Project(path.dirname(o), env).load();
  const issues = storyIssues(storyFiles(p.changes.find(c => c.dir === a)!));
  assert.deepStrictEqual(issues, [], issues.join('\n'));
  // In a new change of its own.
  const b = rs.createChange(o, 'fresh', 'stories', '', 'Fresh');
  const n = rs.addStory(b, o, { cap: 'fresh-cap', title: 'First', key: 'AGE', priority: 'P1', paragraph: '', hr: false });
  assert.strictEqual(n.id, 'AGE-R-07');
  assert.ok(read(path.join(b, 'design.md')).indexOf('## Justification') < read(path.join(b, 'design.md')).indexOf('## Stories'));
});

test('a change: its module in x-group, its title in its main document, its folder with the bundles that name it', () => {
  const { root, os: o, a } = project();
  fs.appendFileSync(path.join(o, 'config.yaml'), 'schema: stories\ngroups:\n  - id: 1\n    name: "Osnova"\n    requires: []\nlazyspec:\n  bundles:\n    all:\n      title: "All"\n      changes: agency-booking, other\n');
  rs.setGroupOf(a, '2'); assert.match(read(path.join(a, '.openspec.yaml')), /x-group: 2\n$/);
  rs.setGroupOf(a, '1'); assert.strictEqual((read(path.join(a, '.openspec.yaml')).match(/x-group/g) || []).length, 1);
  rs.setGroupOf(a, ''); assert.ok(!read(path.join(a, '.openspec.yaml')).includes('x-group'));
  rs.setChangeTitle(path.join(a, 'brief.md'), 'Rezervacije agencija', ['Brief']);
  assert.match(read(path.join(a, 'brief.md')), /^# Brief: Rezervacije agencija|^# Rezervacije agencija/);
  assert.strictEqual(rs.renamedFolder('g2-03-old-name', 'new-name'), 'g2-03-new-name');
  assert.strictEqual(rs.renamedFolder('agency-booking', 'x'), 'x');
  fs.mkdirSync(path.join(o, 'changes', 'other'), { recursive: true });
  fs.writeFileSync(path.join(o, 'changes', 'other', 'notes.md'), 'Depends on agency-booking, not on agency-booking-2.\n');
  const hits = rs.mentionsOf(o, 'agency-booking', a);
  assert.deepStrictEqual(hits.map(f => path.basename(path.dirname(f))), ['other']);
  rs.renameChangeFolder(o, 'agency-booking', 'agency-reservations');
  rs.replaceMentions(hits, 'agency-booking', 'agency-reservations');
  assert.ok(fs.existsSync(path.join(o, 'changes', 'agency-reservations', 'tasks.md')) && !fs.existsSync(a));
  assert.strictEqual(read(hits[0]), 'Depends on agency-reservations, not on agency-booking-2.\n');
  assert.match(read(path.join(o, 'config.yaml')), /changes: agency-reservations, other/);
  assert.throws(() => rs.renameChangeFolder(o, 'agency-reservations', 'other'), /already/);
  void root;
});

test('rename a module: its name in config.yaml; a module without an entry gets one', () => {
  const { root, os: o } = project();
  fs.writeFileSync(path.join(o, 'config.yaml'), 'schema: stories\ngroupLabel: "Modul"\ngroups:\n  - id: 1\n    name: "Osnova"\n    requires: []\n  - id: 2\n    description: "x"\n    requires: [1]\nlazyspec:\n  name: T\n');
  let p = new Project(root, env).load();
  renameConfigGroup(p, '1', 'Temelj "baza"');
  renameConfigGroup(new Project(root, env).load(), '2', 'Upiti');
  renameConfigGroup(new Project(root, env).load(), '7', 'Novi');
  p = new Project(root, env).load();
  assert.deepStrictEqual(p.config.groups.map(g => [g.id, g.name]), [['1', 'Temelj "baza"'], ['2', 'Upiti'], ['7', 'Novi']]);
  assert.strictEqual(p.config.groups[1].description, 'x');
  assert.match(read(path.join(o, 'config.yaml')), /requires: \[1\]\n {2}- id: 7|requires: \[1\]\n(?:.*\n)*lazyspec:/);
  assert.match(read(path.join(o, 'config.yaml')), /lazyspec:\n {2}name: T\n$/);
});

test('reorder changes: the number prefix counted again after a date or g<id>-; only the names that change', () => {
  assert.deepStrictEqual(rs.renumberChanges(['g2-01-b', 'g2-02-a', 'g2-03-c']), [{ from: 'g2-01-b', to: 'g2-01-b' }].slice(1));
  assert.deepStrictEqual(rs.renumberChanges(['g2-03-c', 'g2-01-b', 'g2-02-a']), [{ from: 'g2-03-c', to: 'g2-01-c' }, { from: 'g2-01-b', to: 'g2-02-b' }, { from: 'g2-02-a', to: 'g2-03-a' }]);
  assert.deepStrictEqual(rs.renumberChanges(['agency-booking', 'x']), [{ from: 'agency-booking', to: '01-agency-booking' }, { from: 'x', to: '02-x' }]);
  assert.deepStrictEqual(rs.renumberChanges(['2026-12-01-5-late', '2026-12-01-1-early']), [{ from: '2026-12-01-5-late', to: '2026-12-01-01-late' }, { from: '2026-12-01-1-early', to: '2026-12-01-02-early' }]);
});

test('reorder changes: folders swapped in two steps, the saved wholes and the mentions follow, all at once', () => {
  const { os: o } = project();
  const mk = (n: string, t = '') => { fs.mkdirSync(path.join(o, 'changes', n), { recursive: true }); fs.writeFileSync(path.join(o, 'changes', n, 'brief.md'), t); };
  mk('01-a', 'After 02-b.'); mk('02-b', 'After 01-a.'); mk('03-c');
  fs.appendFileSync(path.join(o, 'config.yaml'), 'lazyspec:\n  bundles:\n    all:\n      title: "All"\n      changes: 01-a, 02-b\n');
  const r = rs.renumberChanges(['02-b', '01-a', '03-c']);
  const names = r.flatMap(x => [x.from]);
  const files = rs.mentionsOf(o, names);
  rs.replaceMentions(files, Object.fromEntries(r.map(x => [x.from, x.to])));
  rs.renameChangeFolders(o, r);
  assert.strictEqual(read(path.join(o, 'changes', '01-b', 'brief.md')), 'After 02-a.');   // 02-b is 01-b now; it named 01-a, 02-a now
  assert.strictEqual(read(path.join(o, 'changes', '02-a', 'brief.md')), 'After 01-b.');
  assert.match(read(path.join(o, 'config.yaml')), /changes: 02-a, 01-b/);
  assert.ok(!fs.readdirSync(path.join(o, 'changes')).some(n => n.includes('.moving')));
});

test('reorder modules: the numbers handed out again in order, everywhere a module id is', () => {
  assert.deepStrictEqual(rs.groupIdMap(['1', '2', '3']), {});
  assert.deepStrictEqual(rs.groupIdMap(['3', '1', '2']), { 3: '1', 1: '2', 2: '3' });
  assert.deepStrictEqual(rs.groupIdMap(['5', '2']), { 5: '2', 2: '5' });
  assert.throws(() => rs.groupIdMap(['1', 'launch']), /number/);
  const { os: o, a } = project();
  fs.writeFileSync(path.join(o, 'config.yaml'), 'schema: stories\ngroups:\n  - id: 1\n    name: "Osnova"\n    requires: []\n  - id: 2\n    name: "Upiti"\n    requires: [1]\n  - id: 3\n    name: "Plaćanje"\n    requires:\n      - 1\n      - 2\nlazyspec:\n  bundles:\n    w:\n      title: "W"\n      groups: 2, 3\n');
  fs.writeFileSync(path.join(o, 'keys.yaml'), 'keys:\n  - { key: AGE, group: 2, name: "Agencije" }\n');
  const other = rs.createChange(o, 'g3-pay', 'stories', '', 'Pay');   // its module only from its folder name
  rs.setGroupOf(a, '2');
  const map = rs.groupIdMap(['3', '1', '2']);   // Plaćanje first
  rs.renumberGroups(o, [{ dir: a, group: '2' }, { dir: other, group: '3' }], map);
  const p = new Project(path.dirname(o), env).load();
  assert.deepStrictEqual(p.config.groups.map(g => [g.id, g.name, g.requires.join(',')]), [['1', 'Plaćanje', '2,3'], ['2', 'Osnova', ''], ['3', 'Upiti', '2']]);
  assert.deepStrictEqual(p.config.bundles[0].groups, ['3', '1']);
  assert.match(read(path.join(o, 'keys.yaml')), /group: 3,/);
  assert.strictEqual(p.changes.find(c => c.dir === a)!.group, '3');       // Upiti (2) is third now
  assert.strictEqual(p.changes.find(c => c.dir === other)!.group, '1');   // g3- said 3: x-group says 1 now
});

test('delete: a story with all its pieces, a change with the saved wholes, a module with every mention of its id', () => {
  const { os: o, a } = project();
  assert.deepStrictEqual(rs.storyWeight(a, 'AGE-R-03'), { criteria: 1, tasks: 1, done: 0 });
  rs.deleteStory(a, 'AGE-R-03');
  assert.deepStrictEqual(ids(a), ['AGE-R-01']);
  assert.ok(!/AGE-R-03/.test(read(path.join(a, 'tasks.md')) + read(path.join(a, 'design.md'))));
  assert.throws(() => rs.deleteStory(a, 'AGE-R-03'), /not in/);
  assert.ok(rs.filesIn(a) >= 4);
  fs.writeFileSync(path.join(o, 'config.yaml'), 'schema: stories\ngroups:\n  - id: 1\n    name: "Osnova"\n    requires: []\n  - id: 2\n    name: "Upiti"\n    requires: [1]\n  - id: 3\n    name: "Plaćanje"\n    requires:\n      - 1\n      - 2\n  - id: 4\n    name: "Kraj"\n    requires: [2, 3]\nlazyspec:\n  bundles:\n    w:\n      title: "W"\n      groups: 2, 3\n    c:\n      title: "C"\n      changes: agency-booking, other\n');
  fs.writeFileSync(path.join(o, 'keys.yaml'), 'keys:\n  - { key: AGE, group: 2, name: "Agencije" }\n  - { key: PAY, group: 3, name: "Plaćanje" }\n');
  const x = rs.createChange(o, 'x-one', 'stories', '2', 'One');
  const g = rs.createChange(o, 'g2-derived', 'stories', '', 'Derived');
  const stuck = rs.deleteGroupDef(o, '2', [{ dir: x, group: '2', groupFrom: 'x-group' }, { dir: g, group: '2', groupFrom: 'folder' }]);
  assert.deepStrictEqual(stuck, ['g2-derived']);
  const p = new Project(path.dirname(o), env).load();
  assert.deepStrictEqual(p.config.groups.map(q => [q.id, q.requires.join(',')]), [['1', ''], ['3', '1'], ['4', '3']]);
  assert.deepStrictEqual(p.config.bundles.find(b => b.id === 'w')!.groups, ['3']);
  assert.match(read(path.join(o, 'keys.yaml')), /group: "", name: "Agencije"[\s\S]*group: 3,/);
  assert.ok(!read(path.join(x, '.openspec.yaml')).includes('x-group'));
  rs.deleteChangeFolder(o, 'agency-booking');
  assert.ok(!fs.existsSync(a));
  assert.match(read(path.join(o, 'config.yaml')), /changes: other\n/);
});
