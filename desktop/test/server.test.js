// LazySpec for Claude, end to end: dist/server.js over stdio (as Claude Desktop runs it) on a copy of
// examples/acme-portal in git, with a bare repository as its remote. node --test desktop/test/

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { after, before, test } = require('node:test');

const SERVER = path.join(__dirname, '..', 'dist', 'server.js');
const EXAMPLE = path.join(__dirname, '..', '..', 'examples', 'acme-portal');
// The Netmedia plugins for run_tool: AIToolbelt cloned next to this repository (skipped without it).
const PLUGINS = path.join(__dirname, '..', '..', '..', 'AIToolbelt', 'plugins');
let tmp, root, child, rl, nextId = 1;
const waiting = new Map();

function git(args, cwd = root) { return cp.execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); }
function call(method, params) {
  const id = nextId++;
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  return new Promise(resolve => waiting.set(id, resolve));
}
async function tool(name, args = {}) {
  const r = await call('tools/call', { name, arguments: args });
  return { text: r.result.content[0].text, isError: r.result.isError };
}
async function ok(name, args) {
  const r = await tool(name, args);
  assert.ok(!r.isError, `${name} failed: ${r.text}`);
  return r.text;
}

before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'lazyspec-'));
  root = path.join(tmp, 'projects', 'acme-portal');
  fs.cpSync(EXAMPLE, root, { recursive: true, filter: s => !s.endsWith('.lazyspec-sync.json') });
  fs.writeFileSync(path.join(root, 'src.cs'), 'public class Refunds { /* RefundWindowDays = 30 */ }\n');
  fs.writeFileSync(path.join(root, '.env'), 'SECRET=1\n');
  git(['init', '-q', '-b', 'develop']);
  git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '-A']);
  git(['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'start']);
  git(['init', '-q', '--bare', path.join(tmp, 'remote.git')], tmp);
  git(['remote', 'add', 'origin', path.join(tmp, 'remote.git')]);
  git(['push', '-q', '-u', 'origin', 'develop']);
  git(['config', 'user.name', 't']); git(['config', 'user.email', 't@t']);
  child = cp.spawn(process.execPath, [SERVER, path.join(tmp, 'projects')], { stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, NETMEDIA_PLUGINS: PLUGINS, PATH: process.env.PATH.split(path.delimiter).filter(d => !/GitHub CLI/i.test(d)).join(path.delimiter) } });
  rl = readline.createInterface({ input: child.stdout });
  rl.on('line', l => { const m = JSON.parse(l); waiting.get(m.id)?.(m); waiting.delete(m.id); });
  const init = await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.strictEqual(init.result.serverInfo.name, 'lazyspec');
});
after(() => { child?.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('lists tools and prompts', async () => {
  const t = await call('tools/list', {});
  const names = t.result.tools.map(x => x.name);
  for (const n of ['about', 'list_plan', 'find', 'edit_document', 'save', 'search_code']) { assert.ok(names.includes(n), n); }
  assert.ok(t.result.tools.find(x => x.name === 'read_code').annotations.readOnlyHint);
  const p = await call('prompts/get', { name: 'clarify', arguments: { change: '01-add-user-signup' } });
  assert.match(p.result.messages[0].content.text, /01-add-user-signup/);
});

test('reads the plan, specs, documents and context', async () => {
  assert.match(await ok('list_projects'), /acme-portal/);
  const plan = JSON.parse(await ok('list_plan'));
  const signup = plan.groups.flatMap(g => g.changes).find(c => c.change === '01-add-user-signup');
  assert.strictEqual(signup.tasks, '5/8');
  assert.match(await ok('list_specs', { with_requirements: true }), /online-payments/);
  assert.match(await ok('read_document', { change: '01-add-user-signup' }), /Documents of 01-add-user-signup/);
  assert.match(await ok('read_document', { spec: 'user-accounts' }), /Requirement/);
  assert.match(await ok('project_context'), /config\.yaml/);
  assert.ok((await tool('read_document', { path: 'src.cs' })).isError, 'read_document stays in openspec/');
});

test('finds, ticks and edits; main specs only through a change', async () => {
  const found = JSON.parse(await ok('find', { query: '1.4' }));
  assert.match(found.results[0].text, /Nightly removal/);
  await ok('tick_task', { change: '01-add-user-signup', task: '1.4' });
  assert.match(fs.readFileSync(path.join(root, 'openspec/changes/01-add-user-signup/tasks.md'), 'utf8'), /- \[x\] 1\.4/);

  await ok('edit_document', { path: 'openspec/changes/01-add-user-signup/tasks.md', old_text: '3.2 Test the e-mail', new_text: '3.2 Test the verification e-mail' });
  const spec = 'openspec/specs/user-accounts/spec.md';
  const text = fs.readFileSync(path.join(root, spec), 'utf8');
  const reqLine = text.split(/\r?\n/).find(l => /^### Requirement:/.test(l));
  const blocked = await tool('edit_document', { path: spec, old_text: reqLine, new_text: `${reqLine} (edited)` });
  assert.ok(blocked.isError && /through a change/.test(blocked.text), blocked.text);
  assert.ok((await tool('write_document', { path: 'src2.cs', content: 'x' })).isError);
  assert.ok((await tool('write_document', { path: 'openspec/specs/x/spec.md', content: 'x' })).isError);

  const req = JSON.parse(await ok('find', { query: reqLine.replace(/^### Requirement:\s*/, ''), kind: 'requirements' })).results.find(r => r.path === spec);
  assert.match(await ok('change_spec_requirement', { path: req.path, line: req.line, new_text: `${reqLine} (edited)\nThe system SHALL do it better.` }), /New change modify-specs-/);
});

test('new change, documents, out of date, undo', async () => {
  assert.match(await ok('new_change', { name: 'Add invoice export', group: '2' }), /add-invoice-export/);
  assert.match(fs.readFileSync(path.join(root, 'openspec/changes/add-invoice-export/.openspec.yaml'), 'utf8'), /^x-group: 2$/m);
  await ok('write_document', { path: 'openspec/changes/add-invoice-export/proposal.md', content: '# Proposal: Add invoice export\n\n## Why\nClients ask.\n\n## What Changes\n- Export.\n' });
  assert.ok((await tool('write_document', { path: 'openspec/changes/add-invoice-export/proposal.md', content: 'x' })).isError, 'no overwrite by default');
  await ok('out_of_date');
  const undo = JSON.parse(await ok('undo_list'));
  const tasks = undo.find(f => f.file.endsWith('01-add-user-signup/tasks.md'));
  assert.ok(tasks && tasks.pieces.length >= 1);
  await ok('undo', { file: tasks.file });
  assert.match(fs.readFileSync(path.join(root, 'openspec/changes/01-add-user-signup/tasks.md'), 'utf8'), /- \[ \] 1\.4/);
});

test('saved wholes: save, replace, remove', async () => {
  const plan = JSON.parse(await ok('list_plan'));
  const names = JSON.stringify(plan).match(/"\d\d-[a-z0-9-]+"/g).map(x => JSON.parse(x)).filter((x, i, a) => a.indexOf(x) === i).slice(0, 2);
  assert.strictEqual(names.length, 2, JSON.stringify(plan).slice(0, 300));
  assert.match(await ok('save_bundle', { title: 'First release', changes: names }), /Saved 'first-release'/);
  assert.match(fs.readFileSync(path.join(root, 'openspec/config.yaml'), 'utf8'), /first-release:/);
  assert.match(await ok('save_bundle', { title: 'First release', changes: names }), /Replaced/);
  assert.ok((await tool('save_bundle', { title: 'One', changes: names.slice(0, 1) })).isError, 'one change is not a whole');
  assert.ok((await tool('save_bundle', { title: 'Nope', groups: ['99'] })).isError, 'an unknown group');
  assert.match(await ok('remove_bundle', { name: 'first-release' }), /removed/);
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'openspec/config.yaml'), 'utf8'), /first-release:/);
  assert.ok((await tool('remove_bundle', { name: 'first-release' })).isError, 'gone');
});

test('code is read-only and secrets stay out', async () => {
  assert.match(await ok('search_code', { query: 'RefundWindowDays' }), /src\.cs:1:/);
  assert.match(await ok('read_code', { path: 'src.cs' }), /class Refunds/);
  assert.ok((await tool('read_code', { path: '.env' })).isError);
  assert.ok((await tool('read_code', { path: '../../x' })).isError);
});

test('process files: the export folder from netmedia: exportDir, the shared knowledge, nothing else', async () => {
  fs.appendFileSync(path.join(root, 'openspec', 'config.yaml'), '\nnetmedia:\n  exportDir: export\n');
  assert.match(await ok('write_file', { path: 'export/offer-plan.json', content: '{"lang": "hr"}' }), /export\/offer-plan\.json: written/);
  assert.match(await ok('write_file', { path: '.claude/offers.yaml', content: 'version: 1\n' }), /written/);
  assert.match(await ok('write_file', { path: '.claude/rules/pm-profile.md', content: '# PM profile\n' }), /written/);
  assert.ok((await tool('write_file', { path: '.claude/offers.yaml', content: 'x' })).isError, 'no overwrite by default');
  for (const bad of ['src.cs', '.claude/settings.json', 'export/offer.docx', '../outside.md', 'openspec/changes/x/proposal.md']) {
    assert.ok((await tool('write_file', { path: bad, content: 'x' })).isError, bad);
  }
  await ok('edit_document', { path: '.claude/offers.yaml', old_text: 'version: 1', new_text: 'version: 2' });
  assert.match(fs.readFileSync(path.join(root, '.claude', 'offers.yaml'), 'utf8'), /version: 2/);
  assert.ok((await tool('edit_document', { path: 'src.cs', old_text: 'class', new_text: 'klass' })).isError, 'code stays read-only');
  const listed = JSON.parse(await ok('list_exports', { pattern: '.json' }));
  assert.strictEqual(listed.folder, 'export');
  assert.deepStrictEqual(listed.files.map(f => f.file), ['export/offer-plan.json']);
  assert.ok((await tool('run_tool', { tool: 'offer-prep', args: ['name', '--number', 'P1', '--title', 'x', '-o', '../../outside.md'] })).isError, 'paths stay inside');
  assert.ok((await tool('run_tool', { tool: 'rm' })).isError, 'only the listed tools');
});

test('export_document writes into the export folder of netmedia: exportDir', async () => {
  const r = await tool('export_document', { format: 'html', item: 'user-accounts' });
  if (/PowerShell is not there/.test(r.text)) { return; }
  assert.ok(!r.isError, r.text);
  assert.match(r.text.replace(/\\/g, '/'), /\/export\/[^/]+\.html$/);
});

test('netmedia.yaml: its exportDir wins over config.yaml, and project_context shows it', async () => {
  const file = path.join(root, 'netmedia.yaml');
  fs.writeFileSync(file, '# Netmedia project settings\nexportDir: "docs/exports" # shared\ntranslation:\n  provider: deepl\n');
  try {
    assert.match(await ok('write_file', { path: 'docs/exports/plan.json', content: '{}' }), /written/);
    assert.strictEqual(JSON.parse(await ok('list_exports', {})).folder, 'docs/exports');
    assert.ok((await tool('write_file', { path: 'export/plan2.json', content: '{}' })).isError, 'the old folder is no longer the export folder');
    const ctx = JSON.parse(await ok('project_context', {}));
    assert.match(ctx['netmedia.yaml'], /exportDir: "docs\/exports"/);
  } finally {
    fs.rmSync(file, { force: true });
    fs.rmSync(path.join(root, 'docs', 'exports'), { recursive: true, force: true });
  }
  assert.strictEqual(JSON.parse(await ok('list_exports', {})).folder, 'export', 'without netmedia.yaml the old setting still works');
});

test('run_tool runs the Netmedia script itself', { skip: !fs.existsSync(PLUGINS) && 'AIToolbelt is not next to this repository' }, async () => {
  const about = JSON.parse(await ok('about'));
  assert.strictEqual(about.netmediaTools['offer-prep'], 'NETMEDIA_PLUGINS');
  const r = await tool('run_tool', { tool: 'offer-prep', args: ['name', '--sequence', '29', '--date', '2026-11-23', '--title', 'Online plaćanja'] });
  if (/Python is not there/.test(r.text)) { return; }
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /P2026-1123-029-Online-placanja-v001/);
  const h = await tool('run_tool', { tool: 'offer-prep', args: ['holidays', '--from', '2026-12-01', '--months', '1'] });
  assert.ok(!h.isError, h.text);
  assert.match(h.text, /2026-12-25/);
});

test('save commits openspec/ and the shared knowledge only, on a branch, and pushes it', async () => {
  fs.appendFileSync(path.join(root, 'src.cs'), '// not a spec\n');
  const r = await ok('save', { message: 'Spec for invoice export' });
  assert.match(r, /new branch spec\/spec-for-invoice-export-\d{8}/);
  assert.match(r, /pushed to origin/);
  const files = git(['show', '--name-only', '--format=', 'HEAD']);
  assert.ok(files.split('\n').filter(Boolean).every(f => f.startsWith('openspec/') || f.startsWith('.claude/')), files);
  assert.match(files, /\.claude\/offers\.yaml/);
  assert.doesNotMatch(files, /^export\//m);
  assert.match(git(['status', '--porcelain']), /src\.cs/);
});

test('a projects folder that is not there: the folder the server runs in', () => {
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'about', arguments: {} } },
  ].map(m => JSON.stringify(m)).join('\n') + '\n';
  const r = cp.spawnSync(process.execPath, [SERVER, path.join(tmp, 'no-such-folder')], { cwd: path.join(tmp, 'projects'), input, encoding: 'utf8' });
  const about = JSON.parse(JSON.parse(r.stdout.split('\n')[1]).result.content[0].text);
  assert.deepStrictEqual(about.projects, ['acme-portal']);
  assert.match(about.foldersNotFound[0], /no-such-folder/);
});

test('find by an item id: its id in each result; openspec/project-tasks.md too', async () => {
  fs.writeFileSync(path.join(root, 'openspec', 'project-tasks.md'), '# Project tasks\n\n## 1. Infra\n\n- [ ] 1.1 ACM-T-04 Set up hosting\n- [ ] ACM-T-040 Backups\n- [ ] ACM-T-05 Monitoring\n');
  const found = JSON.parse(await ok('find', { query: 'acm-t-04' }));
  assert.deepStrictEqual(found.results.map(r => r.id), ['ACM-T-04', 'ACM-T-040']);
  assert.strictEqual(found.results[0].in, 'Project tasks');
  const plain = JSON.parse(await ok('find', { query: '1.4' }));
  assert.ok(plain.results.every(r => r.id === undefined), 'no ids: none in the results');
});
