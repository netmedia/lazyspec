// Runs inside VS Code (run-vscode.ts): the extension activates on the project, its trees, its commands.

import * as assert from 'assert';
import * as cp from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import type { Api } from '../src/extension';
import type { Node } from '../src/tree';

export async function run(): Promise<void> {
  const failures: string[] = [];
  let passed = 0;
  const check = async (name: string, fn: () => unknown) => {
    try { await fn(); passed++; console.log(`  PASS  ${name}`); }
    catch (e) { failures.push(name); console.log(`  FAIL  ${name}\n        ${(e as Error).message}`); }
  };
  const work = process.env.LAZYSPEC_TEST_WORKSPACE!;
  const ext = vscode.extensions.getExtension<Api>('netmedia.lazyspec')!;
  const api = await ext.activate();

  if (process.env.LAZYSPEC_TEST_DEEP) {
    await check('a project below the opened folder (apps/portal): found, node_modules skipped, the sidebar shown', async () => {
      assert.deepStrictEqual(api.projects().map(p => path.relative(work, p.root)), [path.join('apps', 'portal')]);
      await new Promise(r => setTimeout(r, 500));
      assert.ok(api.details.current(), 'the first item selected');
    });
    console.log(`
  ${passed} passed, ${failures.length} failed
`);
    if (failures.length) { throw new Error(failures.join('; ')); }
    return;
  }
  await check('activates on a workspace with openspec/', () => {
    assert.strictEqual(api.projects().length, 1);
    assert.strictEqual(api.projects()[0].name, 'Acme Portal');
  });
  await check('opened in a folder with openspec/: the sidebar shown, the first item details', async () => {
    await new Promise(r => setTimeout(r, 500));
    const sel = api.details.current();
    assert.ok(sel && sel.kind === 'group' && sel.id === '1', JSON.stringify(sel && sel.kind));
  });
  await check('its commands are there', async () => {
    const all = await vscode.commands.getCommands(true);
    for (const c of ['lazyspec.read', 'lazyspec.readAsOne', 'lazyspec.readGroups', 'lazyspec.editItem', 'lazyspec.deleteItems', 'lazyspec.agentItems', 'lazyspec.sync', 'lazyspec.undoItem', 'lazyspec.find', 'lazyspec.export', 'lazyspec.exportGroups', 'lazyspec.newChange', 'lazyspec.validate', 'lazyspec.archive', 'lazyspec.openTui', 'lazyspec.openFile']) {
      assert.ok(all.includes(c), c);
    }
  });
  await check('the plan by group: phases by id, ungrouped last, the label from config.yaml', () => {
    const roots = api.plan.getChildren();
    assert.deepStrictEqual(roots.map(n => (api.plan.getTreeItem(n).label as string)), ['Phase 1 – Accounts', 'Phase 2 – Orders', 'Ungrouped']);
    const g1 = api.plan.getChildren(roots[0]);
    assert.strictEqual(api.plan.getTreeItem(g1[0]).label, '01 Add user sign-up');
    assert.strictEqual(api.plan.getTreeItem(g1[0]).description, '5/8');
  });
  await check('a change: its documents; tasks with checkboxes; delta specs down to scenarios', () => {
    const change = api.plan.getChildren(api.plan.getChildren()[0])[0];
    const docs = api.plan.getChildren(change);
    assert.deepStrictEqual(docs.map(d => api.plan.getTreeItem(d).label), ['Proposal', 'Specs', 'Design', 'Tasks', 'Models']);
    const tasks = docs.find(d => api.plan.getTreeItem(d).label === 'Tasks')!;
    const group = api.plan.getChildren(tasks)[0];
    const items = api.plan.getChildren(group).map(t => api.plan.getTreeItem(t));
    assert.strictEqual(items[3].label, '1.4 Nightly removal of unverified accounts');
    assert.strictEqual(items[3].checkboxState, vscode.TreeItemCheckboxState.Unchecked);
    assert.strictEqual(items[0].checkboxState, vscode.TreeItemCheckboxState.Checked);
    const caps = api.plan.getChildren(docs[1]);
    const reqs = api.plan.getChildren(caps[1]);
    assert.strictEqual(api.plan.getTreeItem(reqs[0]).label, 'Self sign-up');
    assert.ok(api.plan.getChildren(reqs[0]).length >= 1);
  });
  await check('the scope: specs, their requirements and scenarios', () => {
    const specs = api.scope.getChildren();
    assert.ok(specs.length >= 5);
    const ua = specs.find(s => api.scope.getTreeItem(s).label === 'User accounts')!;
    const kids = api.scope.getChildren(ua);
    assert.deepStrictEqual(kids.slice(0, 3).map(k => api.scope.getTreeItem(k).label), ['Purpose', 'Sign in', 'Password reset']);
    assert.deepStrictEqual(kids.slice(0, 2).map(k => api.scope.getTreeItem(k).contextValue), ['item.sec', 'item.req']);
  });
  await check('flat on lazyspec.grouped false', async () => {
    await vscode.workspace.getConfiguration('lazyspec').update('grouped', false, vscode.ConfigurationTarget.Workspace);
    await new Promise(r => setTimeout(r, 300));
    assert.deepStrictEqual(api.plan.getChildren().map(n => (n as Node).kind), ['change', 'change', 'change']);
    await vscode.workspace.getConfiguration('lazyspec').update('grouped', true, vscode.ConfigurationTarget.Workspace);
  });
  await check('a task ticked: its box in tasks.md, the tree after it', async () => {
    const file = path.join(work, 'openspec', 'changes', '01-add-user-signup', 'tasks.md');
    const p = api.projects()[0];
    const task = p.changes.find(c => c.name === '01-add-user-signup')!.taskGroups[0].tasks[3];
    await vscode.commands.executeCommand('lazyspec.openFile', file, task.line);
    const ed = vscode.window.activeTextEditor!;
    assert.strictEqual(ed.selection.active.line, task.line - 1, 'opened at its line');
    // As the checkbox does: the line's box, saved.
    const edit = new vscode.WorkspaceEdit();
    const line = ed.document.lineAt(task.line - 1);
    edit.replace(ed.document.uri, line.range, line.text.replace('[ ]', '[x]'));
    await vscode.workspace.applyEdit(edit);
    await ed.document.save();
    assert.ok(fs.readFileSync(file, 'utf8').includes('- [x] 1.4 Nightly removal'));
    api.reload();
    assert.strictEqual(api.plan.getTreeItem(api.plan.getChildren(api.plan.getChildren()[0])[0]).description, '6/8');
  });
  await check('details: a change, a group, a spec render', () => {
    const p = api.projects()[0];
    api.details.show({ kind: 'change', project: p, change: p.changes[0] });
    api.details.show({ kind: 'group', project: p, id: '2' });
    api.details.show({ kind: 'spec', project: p, spec: p.specs[0] });
  });
  await check('a document\'s sections are items; a task, a requirement, a scenario too (edit, delete, the agent)', () => {
    const change = api.plan.getChildren(api.plan.getChildren()[0])[0];
    const proposal = api.plan.getChildren(change)[0];
    const secs = api.plan.getChildren(proposal).map(n => api.plan.getTreeItem(n));
    assert.ok(secs.some(s => s.label === 'Why') && secs.every(s => s.contextValue === 'item.sec'), secs.map(s => s.label).join(', '));
  });
  await check('formatted: the built-in Markdown renders with source lines (Read finds its items by them)', async () => {
    const html = await vscode.commands.executeCommand<string>('markdown.api.render', '# T\n\n- [ ] 1.1 A task\n\n### Requirement: R\n');
    assert.ok(typeof html === 'string' && /data-line="2"/.test(html) && /data-line="4"/.test(html), String(html).slice(0, 300));
  });
  await check('Read opens: a change, its documents as tabs', async () => {
    await vscode.commands.executeCommand('lazyspec.read', { type: 'change', root: api.projects()[0].root, name: '01-add-user-signup' });
    await new Promise(r => setTimeout(r, 800));
    const tabs = vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => t.label);
    assert.ok(tabs.includes('01 Add user sign-up'), tabs.join(', '));
  });
  await check('Read\'s page: tasks with their checkboxes, each item one element (its script in a browser)', async () => {
    const browser = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(b => fs.existsSync(b));
    if (!browser) { console.log('        (no Edge or Chrome: skipped)'); return; }
    await vscode.commands.executeCommand('lazyspec.read', { type: 'change', root: api.projects()[0].root, name: '01-add-user-signup' });
    await new Promise(r => setTimeout(r, 500));
    // The Tasks tab: the panel's last page is the first tab; draw the tasks' one.
    const { ReadPanel } = require('../src/read');
    const page = path.join(os.tmpdir(), `lazyspec-read-${Date.now()}.html`);
    const profile = path.join(os.tmpdir(), `lazyspec-read-profile-${Date.now()}`);
    const html = String(ReadPanel.lastHtml).replace('<head>', '<head><script>window.acquireVsCodeApi = () => ({ postMessage() {} });</script>');
    fs.writeFileSync(page, html);
    try {
      const dom = cp.execFileSync(browser, ['--headless=new', '--disable-gpu', `--user-data-dir=${profile}`, '--dump-dom', 'file:///' + page.replace(/\\/g, '/')], { encoding: 'utf8', timeout: 60000 });
      if (!dom.trim()) { console.log('        (the headless browser gave no page: skipped)'); return; }
      const items = (dom.match(/class="[^"]*\bitem\b[^"]*"/g) || []).length;
      assert.ok(items >= 3, `items: ${items}`);
      assert.ok(!/<ul[^>]*data-item=/.test(dom), 'a list is not an item, its entries are');
      assert.ok(/<h2[^>]*data-item="\d+"[^>]*>Why/.test(dom) || /<h2[^>]*class="[^"]*item[^"]*"[^>]*>Why/.test(dom), 'the section ## Why is an item');
    } finally { fs.rmSync(page, { force: true }); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* the browser may still hold it: a temporary folder */ } }
    // The tasks' document: checkboxes, without the [ ] text.
    const tasksHtml = await vscode.commands.executeCommand<string>('markdown.api.render', fs.readFileSync(path.join(work, 'openspec', 'changes', '01-add-user-signup', 'tasks.md'), 'utf8'));
    assert.ok(/<li data-line="\d+"[^>]*>\[x\] 1\.1/.test(tasksHtml), 'tasks rendered as text with their box: the page turns them into checkboxes');
  });
  await check('Read\'s story page: what it shows is editable - a click on a criterion or the story\'s heading edits that item', async () => {
    const browser = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(b => fs.existsSync(b));
    if (!browser) { console.log('        (no Edge or Chrome: skipped)'); return; }
    // A story change (test/fixtures/stories) in the demo project.
    const dir = path.join(work, 'openspec', 'changes', 'agency-booking');
    fs.cpSync(path.resolve(__dirname, '..', '..', 'test', 'fixtures', 'stories', 'openspec', 'changes', 'agency-booking'), dir, { recursive: true });
    api.reload();
    await vscode.commands.executeCommand('lazyspec.read', { type: 'change', root: api.projects()[0].root, name: 'agency-booking' });
    await new Promise(r => setTimeout(r, 800));
    const { ReadPanel } = require('../src/read');
    const panel = [...ReadPanel.panels.values()].find((p: { target: { kind: string; change?: { name: string } } }) => p.target.kind === 'change' && p.target.change?.name === 'agency-booking');
    assert.ok(panel, 'the panel of agency-booking');
    // The page in a browser: click the criterion AGE-S-20, then the story's heading; what it posts, into the page.
    const shim = '<script>window.acquireVsCodeApi = () => ({ postMessage(m) { (window.__posted = window.__posted || []).push(m); } });</script>';
    const clicks = `<script>
      const li = [...document.querySelectorAll('section.story li')].find(x => x.textContent.includes('AGE-S-20'));
      if (li) { li.click(); }
      const head = [...document.querySelectorAll('.edit-head')].find(x => x.textContent.includes('AGE-R-03'));
      if (head) { head.click(); }
      // The lists keep their marks: a bullet in Justification, a number in the criteria.
      const bullet = [...document.querySelectorAll('section.story li')].find(x => x.textContent.includes('Functional not included'));
      document.body.dataset.bullet = bullet ? getComputedStyle(bullet).listStyleType : 'no li';
      document.body.dataset.number = li ? getComputedStyle(li).listStyleType : 'no li';
      // Ctrl+F: LazySpec's find.
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }));
      document.body.dataset.posted = JSON.stringify(window.__posted || []);
      document.body.dataset.crit = li ? li.dataset.item || 'none' : 'no li';
      document.body.dataset.head = head ? head.dataset.item || 'none' : 'no head';
    </script></body>`;
    const html = String(ReadPanel.lastHtml).replace('<head>', '<head>' + shim).replace(/<\/body>(?![\s\S]*<\/body>)/, clicks);
    const page = path.join(os.tmpdir(), `lazyspec-story-${Date.now()}.html`), profile = path.join(os.tmpdir(), `lazyspec-story-profile-${Date.now()}`);
    fs.writeFileSync(page, html);
    try {
      const dom = cp.execFileSync(browser, ['--headless=new', '--disable-gpu', `--user-data-dir=${profile}`, '--dump-dom', 'file:///' + page.replace(/\\/g, '/')], { encoding: 'utf8', timeout: 60000 });
      if (!dom.trim()) { console.log('        (the headless browser gave no page: skipped)'); return; }
      const attr = (n: string) => { const m = new RegExp(`data-${n}="([^"]*)"`).exec(dom); return m ? m[1].replace(/&quot;/g, '"') : ''; };
      assert.ok(/<section class="part story"/.test(dom), 'the story pages are marked editable');
      assert.deepStrictEqual([attr('bullet'), attr('number')], ['disc', 'decimal'], 'a story page\'s lists keep their bullets and numbers');
      assert.ok(/class="name edit-head"[^>]*>AGE-R-03 Upit i odluka vlasnika</.test(dom), 'the heading is the ID and the title, and opens the story');
      // A click opens the file at the line it shows: the scenario's, the requirement's; Ctrl+F asks for find.
      const posted = JSON.parse(attr('posted') || '[]') as { cmd: string; file?: string; line?: number }[];
      const spec = path.join(dir, 'specs', 'agency-access', 'spec.md');
      const lineOf = (text: string) => fs.readFileSync(spec, 'utf8').split(/\r?\n/).findIndex(l => l.includes(text)) + 1;
      assert.deepStrictEqual(posted.map(p => [p.cmd, p.file && path.relative(dir, p.file), p.line]), [
        ['editAt', path.join('specs', 'agency-access', 'spec.md'), lineOf('#### Scenario: AGE-S-20')],
        ['editAt', path.join('specs', 'agency-access', 'spec.md'), lineOf('### Requirement: AGE-R-03')],
        ['find', undefined, undefined]], attr('posted'));
      const crit = Number(attr('crit')), head = Number(attr('head'));
      // The ids are the panel's items: the scenario AGE-S-20 and the requirement AGE-R-03 in the spec.
      const e = (i: number) => panel.entries[i] as { kind: string; id?: string; path: string };
      assert.deepStrictEqual([e(crit).kind, e(crit).id], ['scn', 'AGE-S-20']);
      assert.deepStrictEqual([e(head).kind, e(head).id], ['req', 'AGE-R-03']);
      // Justification and Dev notes: design.md's sections.
      const items = [...dom.matchAll(/<(?:li|p|h3)[^>]*data-item="(\d+)"[^>]*>([\s\S]{0,60})/g)].map(m => ({ e: e(Number(m[1])), text: m[2] }));
      const made = items.find(x => x.text.includes('Made up'));
      assert.ok(made && made.e.kind === 'sec' && made.e.path.endsWith('design.md'), JSON.stringify(made));
      // lazyspec.openAtLine: the file, the cursor on that line (here in the source).
      const cfg = vscode.workspace.getConfiguration('lazyspec');
      const was = cfg.inspect('documents')?.globalValue;
      await cfg.update('documents', 'source', vscode.ConfigurationTarget.Global);
      try {
        await vscode.commands.executeCommand('lazyspec.openAtLine', spec, lineOf('#### Scenario: AGE-S-20'));
        const ed = vscode.window.activeTextEditor;
        assert.ok(ed && path.relative(dir, ed.document.uri.fsPath) === path.join('specs', 'agency-access', 'spec.md'), ed?.document.uri.fsPath);
        assert.strictEqual(ed!.selection.active.line + 1, lineOf('#### Scenario: AGE-S-20'));
      } finally { await cfg.update('documents', was, vscode.ConfigurationTarget.Global); await vscode.commands.executeCommand('workbench.action.closeActiveEditor'); }
    } finally {
      fs.rmSync(page, { force: true }); try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch { /* the browser may still hold it */ }
      fs.rmSync(dir, { recursive: true, force: true }); api.reload();
    }
  });
  await check('out of date: a delta spec changed after the tasks - marked in the plan, the details say what', async () => {
    const spec = path.join(work, 'openspec', 'changes', '01-add-user-signup', 'specs', 'user-accounts', 'spec.md');
    fs.writeFileSync(spec, fs.readFileSync(spec, 'utf8') + '\n### Requirement: Nickname\nThe system SHALL keep a nickname.\n\n#### Scenario: Set\n- **WHEN** the customer sets it\n- **THEN** it is kept\n');
    api.reload();
    const item = api.plan.getTreeItem(api.plan.getChildren(api.plan.getChildren()[0])[0]);
    assert.ok(String(item.description).endsWith('out of date'), String(item.description));
    assert.strictEqual(item.contextValue, 'staleChange');
  });
  await check('undo: the files changed since the commit, by piece', async () => {
    api.reload();
    const files = api.undo.getChildren();
    const labels = files.map(f => String(api.undo.getTreeItem(f).label));
    assert.ok(labels.some(l => l.endsWith('tasks.md')) && labels.some(l => l.endsWith('user-accounts/spec.md')), labels.join(', '));
    const tasks = files.find(f => String(api.undo.getTreeItem(f).label).endsWith('tasks.md'))!;
    assert.strictEqual(api.undo.getTreeItem(api.undo.getChildren(tasks)[0]).label, '1.4 Nightly removal of unverified accounts');
  });
  await check('the agent\'s sync in the background: exit 1 - not marked; exit 0 - validated, marked (a document it left: in sync)', async () => {
    const { completeSync } = require('../src/agent');
    const ops = require('../src/ops');
    const p = api.projects()[0];
    const ch = path.join(work, 'openspec', 'changes', '01-add-user-signup');
    ops.setInSync(p, p.changes.find(c => c.name === '01-add-user-signup'));
    fs.appendFileSync(path.join(ch, 'proposal.md'), '\nA late note.\n');
    api.reload();
    const c = p.changes.find(x => x.name === '01-add-user-signup')!;
    const docs = ops.syncState(p).get(c.name);
    assert.deepStrictEqual(docs.map((d: { doc: { id: string } }) => d.doc.id).sort(), ['design', 'specs']);
    const file = ops.saveSyncSnapshot(p, c, docs, ops.savePrompt(p, 'sync-01-add-user-signup', ops.syncPrompt(p, c, docs)));
    fs.appendFileSync(path.join(ch, 'design.md'), '\nUpdated by the agent.\n');
    await completeSync(p, file, 1);
    assert.ok(fs.existsSync(file), 'exit code 1: not marked (the snapshot kept)');
    api.reload();
    assert.ok(String(api.plan.getTreeItem(api.plan.getChildren(api.plan.getChildren()[0])[0]).description).endsWith('out of date'), 'still out of date');
    await completeSync(p, file, 0);
    await new Promise(r => setTimeout(r, 300));
    assert.ok(!fs.existsSync(file), 'exit code 0, validated: marked (the snapshot used up)');
    api.reload();
    const item = api.plan.getTreeItem(api.plan.getChildren(api.plan.getChildren()[0])[0]);
    assert.ok(!String(item.description).includes('out of date'), `in sync: ${item.description}`);
  });
  await check('several out-of-date changes, one agent run: each validated and marked', async () => {
    const { completeSyncs } = require('../src/agent');
    const ops = require('../src/ops');
    const p = api.projects()[0];
    for (const n of ['01-add-user-signup', '03-add-order-history']) {
      ops.setInSync(p, p.changes.find(c => c.name === n));
      fs.appendFileSync(path.join(work, 'openspec', 'changes', n, 'proposal.md'), '\nA batch note.\n');
    }
    api.reload();
    const st = ops.syncState(p);
    const items = ['01-add-user-signup', '03-add-order-history'].map(n => ({ change: p.changes.find(c => c.name === n)!, stale: st.get(n) }));
    const rel = ops.savePrompt(p, 'sync-2-changes', ops.syncPromptMany(p, items));
    const files = items.map(i => ops.saveSyncSnapshot(p, i.change, i.stale, rel, true));
    await completeSyncs(p, files, 0);
    await new Promise(r => setTimeout(r, 300));
    assert.ok(files.every(f => !fs.existsSync(f)), 'both snapshots used up');
    api.reload();
    assert.strictEqual(ops.syncState(p).size, 0, 'both in sync');
  });
  await check('a document opens in the formatted editor (lazyspec.documents: formatted); the title bar\'s options', async () => {
    const file = path.join(work, 'openspec', 'changes', '01-add-user-signup', 'proposal.md');
    await vscode.commands.executeCommand('lazyspec.openDocument', file);
    await new Promise(r => setTimeout(r, 1500));
    const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    assert.ok(tab && tab.input instanceof vscode.TabInputCustom && tab.input.viewType === 'lazyspec.formatted', `active: ${tab?.label}`);
    const pkg = vscode.extensions.getExtension('netmedia.lazyspec')!.packageJSON;
    assert.ok(pkg.contributes.menus['lazyspec.mdOptions'].some((m: { command: string }) => m.command === 'lazyspec.showSource'));
    assert.ok(fs.existsSync(path.join(vscode.extensions.getExtension('netmedia.lazyspec')!.extensionPath, 'out', 'webview', 'editor.js')), 'the editor bundled');
    await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  });
  await check('everything formatted: an item clicked (a task) opens the formatted editor; openspec\'s .md the default; Source: the text', async () => {
    const tasks = path.join(work, 'openspec', 'changes', '01-add-user-signup', 'tasks.md');
    const change = api.plan.getChildren(api.plan.getChildren()[0])[0];
    const tasksDoc = api.plan.getChildren(change).find(d => api.plan.getTreeItem(d).label === 'Tasks')!;
    const task = api.plan.getChildren(api.plan.getChildren(tasksDoc)[0])[0];
    const cmd = api.plan.getTreeItem(task).command!;
    assert.strictEqual(cmd.command, 'lazyspec.openAt');
    await vscode.commands.executeCommand(cmd.command, ...(cmd.arguments || []));
    await new Promise(r => setTimeout(r, 1500));
    let tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    assert.ok(tab && tab.input instanceof vscode.TabInputCustom && tab.input.viewType === 'lazyspec.formatted' && tab.input.uri.fsPath.toLowerCase() === tasks.toLowerCase(), `active: ${tab?.label}`);
    await new Promise(r => setTimeout(r, 500));
    const assoc = vscode.workspace.getConfiguration('workbench').get<Record<string, string>>('editorAssociations') || {};
    assert.strictEqual(assoc['**/openspec/**/*.md'], 'lazyspec.formatted', JSON.stringify(assoc));
    // A document's link (Details' DOCUMENTS: no item to go to): formatted too.
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
    const design = path.join(work, 'openspec', 'changes', '01-add-user-signup', 'design.md');
    await vscode.commands.executeCommand('lazyspec.openAt', design, 0, '');
    await new Promise(r => setTimeout(r, 1500));
    tab = vscode.window.tabGroups.activeTabGroup.activeTab;
    assert.ok(tab && tab.input instanceof vscode.TabInputCustom && tab.input.viewType === 'lazyspec.formatted' && tab.input.uri.fsPath.toLowerCase() === design.toLowerCase(), `a document's link: ${tab?.label}`);
    await vscode.commands.executeCommand('lazyspec.showSource', vscode.Uri.file(tasks));
    await new Promise(r => setTimeout(r, 800));
    assert.ok(vscode.window.activeTextEditor?.document.uri.fsPath.toLowerCase() === tasks.toLowerCase(), 'Source: the Markdown in the text editor');
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
  await check('the panes: Ctrl+Alt (Mac Control+Option) and P, S, D, U, H - none of VS Code\'s own keys', async () => {
    const pkg = vscode.extensions.getExtension('netmedia.lazyspec')!.packageJSON;
    const keys = Object.fromEntries(pkg.contributes.keybindings.filter((k: { key: string }) => k.key.startsWith('ctrl+alt+')).map((k: { command: string; key: string }) => [k.command, k.key]));
    assert.deepStrictEqual(['lazyspec.focusPlan', 'lazyspec.focusScope', 'lazyspec.focusDetails', 'lazyspec.focusUndo', 'lazyspec.focusEditor'].map(c => keys[c]), ['ctrl+alt+p', 'ctrl+alt+s', 'ctrl+alt+d', 'ctrl+alt+u', 'ctrl+alt+h']);
    // VS Code's default keys (this platform's): none of LazySpec's global ones among them.
    const text = (await vscode.workspace.openTextDocument(vscode.Uri.parse('vscode://defaultsettings/keybindings.json'))).getText();
    const all: { key: string; command: string }[] = JSON.parse(text.split('\n').filter(l => !l.trim().startsWith('//')).join('\n'));
    const theirs = new Map(all.filter(k => !k.command.startsWith('lazyspec.') && !k.command.startsWith('-')).map(k => [k.key.toLowerCase(), k.command]));
    for (const k of pkg.contributes.keybindings.filter((x: { when?: string }) => !x.when)) {
      assert.ok(!theirs.has(k.key), `${k.key} is VS Code's own: ${theirs.get(k.key)}`);
    }
    for (const c of ['lazyspec.focusPlan', 'lazyspec.focusScope', 'lazyspec.focusDetails', 'lazyspec.focusUndo', 'lazyspec.focusPlan']) { await vscode.commands.executeCommand(c); }
  });
  await check('Help and Keys opens; every key has its Mac one (or is the same there)', async () => {
    await vscode.commands.executeCommand('lazyspec.help');
    await new Promise(r => setTimeout(r, 500));
    assert.ok(vscode.window.tabGroups.all.flatMap(g => g.tabs).some(t => t.label === 'LazySpec: Help'));
    const pkg = vscode.extensions.getExtension('netmedia.lazyspec')!.packageJSON;
    const same = ['f2', 'space', 'ctrl+alt+enter', 'tab', 'shift+tab'];
    for (const k of pkg.contributes.keybindings) { assert.ok(k.mac || same.includes(k.key), `${k.command}: no Mac key`); }
    await vscode.commands.executeCommand('workbench.action.closeAllEditors');
  });
  await check('the bundled lazyspec.ps1 is in the extension', () => {
    assert.ok(fs.existsSync(path.join(vscode.extensions.getExtension('netmedia.lazyspec')!.extensionPath, 'kit', 'lazyspec.ps1')));
  });
  console.log(`\n  ${passed} passed, ${failures.length} failed\n`);
  if (failures.length) { throw new Error(`${failures.length} failed: ${failures.join('; ')}`); }
}
