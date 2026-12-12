// After npm run build: node test/development/tableJourney.mts
// Run in a disposable VM. Drives the VS Code webview and checks the saved Markdown.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser, type Frame, type Locator } from 'playwright-core';

const root = path.resolve(import.meta.dirname, '../..');
const code = process.env.VSCODE_EXE ?? '/Applications/Visual Studio Code.app/Contents/MacOS/Code';
const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
const endTable = '| End |\n| --- |\n| EndCell |\n';
const diagramSource = '```mermaid\nflowchart LR\n  A["First step"] --> B["Finish"]\n```\n';
const tail = diagramSource + '\n' + endTable;
const source = 'Before **bold**.\n\n| Name | Qty |\n|:-----|----:|\n| Alpha | 1 |\n| Beta | 2 |\n\nAfter *italic*.\n\n' + tail;

async function until<T>(check: () => T | Promise<T>, label: string) {
  for (let i = 0; i < 150; i++) {
    const result = await check();
    if (result) return result;
    await delay(200);
  }
  throw new Error(`Timed out waiting for ${label}`);
}

async function screenshot(frame: Frame, name: string) {
  if (!process.env.MD_EVIDENCE) return;
  await fs.mkdir(process.env.MD_EVIDENCE, { recursive: true });
  await frame.page().screenshot({ path: path.join(process.env.MD_EVIDENCE, name + '.png') });
}

async function closeTab(tab: Locator) {
  await tab.hover();
  await tab.locator('.tab-actions .action-label').first().click();
}

async function mermaidJourney(frame: Frame, key: (name: string) => Promise<void>, file: string) {
  const block = frame.locator('.md-mermaid-block');
  const artwork = block.locator('.md-preview-artwork > svg');
  const shape = (text: string) => artwork.locator('g.node').filter({ hasText: text });
  await shape('First step').waitFor();
  await artwork.hover();
  const zoom = block.getByRole('button', { name: 'Zoom diagram' });
  await zoom.click();
  const viewer = frame.getByRole('dialog', { name: 'Mermaid diagram' });
  await viewer.getByRole('button', { name: 'Zoom in' }).click();
  await screenshot(frame, 'mermaid-zoom');
  await key('Escape');
  await viewer.waitFor({ state: 'hidden' });
  assert.equal(await zoom.evaluate((button) => document.activeElement === button), true);

  await block.getByRole('button', { name: 'Edit diagram', exact: true }).click();
  await block.locator('.md-dg-canvas').waitFor();
  await shape('First step').dblclick();
  await block.locator('.md-dg-rename').fill('Publish release');
  await key('Enter');
  await shape('Publish release').waitFor();
  await frame.getByRole('button', { name: 'Block options', exact: true }).waitFor({ state: 'hidden' });
  await screenshot(frame, 'mermaid-edit');
  await key(`${mod}+z`);
  await shape('First step').waitFor();
  await key(`${mod}+Shift+z`);
  await shape('Publish release').waitFor();
  await block.getByRole('button', { name: 'Done editing the diagram' }).click();
  await block.getByRole('button', { name: 'Source', exact: true }).click();
  assert.match(await block.locator('pre > code').textContent() ?? '', /Publish release/);
  await key('Escape');
  await shape('Publish release').waitFor();
  await key(`${mod}+s`);
  await until(async () => (await fs.readFile(file, 'utf8')).includes('A["Publish release"] --> B["Finish"]'), 'edited Mermaid source on disk');
  console.log('Passed Mermaid in VS Code: preview, zoom, focus return, visual rename, undo/redo, Source, and save');
}

async function main() {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'md-table-journey-'));
  const user = path.join(tmp, 'user');
  const file = path.join(tmp, 'table.md');
  await fs.mkdir(path.join(user, 'User'), { recursive: true });
  await fs.writeFile(path.join(user, 'User', 'settings.json'), JSON.stringify({
    'workbench.editorAssociations': { '*.md': 'mdEditor.word' },
    'mdEditor.diagramEditor': 'inline',
    'workbench.startupEditor': 'none',
    'workbench.colorTheme': process.env.MD_THEME ?? 'Light Modern',
    'workbench.colorCustomizations': { '[Kimbie Dark]': { 'mdEditor.documentForeground': '#E0D5C4' } },
    'onboarding.enabled': false,
    'telemetry.telemetryLevel': 'off',
  }));
  await fs.writeFile(file, source);
  const app = spawn(code, [
    '--new-window', '--disable-extensions', '--disable-workspace-trust',
    `--user-data-dir=${user}`, `--extensions-dir=${path.join(tmp, 'extensions')}`,
    `--extensionDevelopmentPath=${root}`, '--remote-debugging-port=0', file,
  ], { stdio: ['ignore', 'ignore', 'inherit'] });
  const closed = once(app, 'exit');
  let browser: Browser | undefined;
  try {
    const port = await until(async () => {
      const info = await fs.readFile(path.join(user, 'DevToolsActivePort'), 'utf8').catch(() => '');
      return Number(info.split('\n')[0]);
    }, 'VS Code debugging endpoint');
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    const editorFrame = () => until(async () => {
      for (const page of browser!.contexts()[0].pages()) {
        for (const frame of page.frames()) {
          if (await frame.locator('.ProseMirror table th').count().catch(() => 0)) return frame;
        }
      }
    }, 'Word View table');
    let frame = await editorFrame();
    const workbench = frame.page();
    const tabs = workbench.getByRole('tab', { name: /table\.md/ });
    const toolbar = workbench.locator('.editor-group-container.active .editor-actions');
    const titleAction = async (label: string) => {
      const action = toolbar.getByRole('button', { name: label, exact: false });
      await action.waitFor({ state: 'visible' });
      const theme = await frame.locator('body').evaluate((body) => body.matches('.vscode-dark, .vscode-high-contrast')) ? 'dark' : 'light';
      assert.match(await action.evaluate((el) => getComputedStyle(el).backgroundImage), new RegExp(`toolbar-${theme}\\.svg`));
      return action;
    };
    const welcome = frame.page().locator('.onboarding-a-close-btn');
    if (await welcome.isVisible()) await welcome.click();
    if (process.env.MD_CLIPBOARD_ONLY) {
      const block = frame.locator('.md-mermaid-block');
      await block.locator('.md-preview-artwork > svg').waitFor();
      await block.getByRole('button', { name: 'Copy diagram as image' }).click();
      await frame.getByText('Diagram copied as an image', { exact: true }).waitFor();
      const formats = execFileSync('/usr/bin/osascript', ['-e', 'clipboard info'], { encoding: 'utf8' });
      assert.match(formats, /PNGf|PNG picture/i);
      console.log('Passed PNG copy through the VS Code webview and macOS clipboard');
      return;
    }
    if (process.env.MD_THEME === 'Default High Contrast') {
      await frame.locator('body.vscode-high-contrast').waitFor();
    }
    if (process.env.MD_THEME === 'Solarized Dark') {
      await frame.locator('body.vscode-dark.md-theme-colors').waitFor();
      const colours = await frame.locator('body').evaluate((body) => {
        const style = getComputedStyle(body);
        return [style.backgroundColor, style.color];
      });
      assert.deepEqual(colours, ['rgb(0, 43, 54)', 'rgb(131, 148, 150)']);
      console.log('Passed Solarized Dark editor background and text colours');
    }
    if (process.env.MD_THEME === 'Kimbie Dark') {
      await frame.locator('body.vscode-dark.md-theme-colors').waitFor();
      const colours = await frame.locator('.md-page').evaluate((page) => {
        const theme = getComputedStyle(document.body);
        return [theme.backgroundColor, theme.color, getComputedStyle(page).color];
      });
      assert.deepEqual(colours, ['rgb(34, 26, 15)', 'rgb(211, 175, 134)', 'rgb(224, 213, 196)']);
      console.log('Passed the Kimbie Dark Markdown-only foreground override');
    }
    const key = (name: string) => frame.page().keyboard.press(name);
    const rows = () => frame.locator('.ProseMirror table').first().locator('tr');
    const checkRows = async (expected: string[][]) => {
      let actual: (string | null)[][] | undefined;
      try {
        await until(async () => {
          actual = await rows().evaluateAll((trs) => trs.map((tr) => Array.from((tr as HTMLTableRowElement).cells, (cell) => cell.textContent)));
          return JSON.stringify(actual) === JSON.stringify(expected);
        }, 'table rows');
      } catch (err) {
        if (actual) assert.deepEqual(actual, expected);
        throw err;
      }
    };
    const caret = (tag: string, value: string) => until(() => frame.evaluate(([tag, value]) => {
      const node = getSelection()?.anchorNode;
      const el = node instanceof Element ? node : node?.parentElement;
      return el?.closest(tag)?.textContent === value;
    }, [tag, value] as const), `caret in ${tag} "${value}"`);

    const header = ['Name', 'Qty'];
    const alpha = ['Alpha', '1'];
    const beta = ['Beta', '2'];
    await checkRows([header, alpha, beta]);
    const viewSettings = frame.getByRole('button', { name: 'View settings' });
    await viewSettings.waitFor({ state: 'visible' });
    assert.equal(await viewSettings.evaluate((button) => getComputedStyle(button).opacity), '0.6');
    const widths = frame.getByRole('menu', { name: 'Page width' });
    await viewSettings.click();
    assert.equal(await widths.getByRole('menuitemradio').count(), 4);
    assert.equal(await widths.getByRole('menuitemradio').nth(2).getAttribute('id'),
      await widths.getByRole('menuitemradio', { name: 'Wide', exact: true }).getAttribute('id'));
    await key('Escape');
    await widths.waitFor({ state: 'hidden' });
    assert.equal(await viewSettings.evaluate((button) => document.activeElement === button), true);
    await viewSettings.press('Enter');
    await widths.getByRole('menuitemradio', { name: 'Full', exact: true }).click();
    await frame.locator('body[data-page-width="full"]').waitFor();
    const measure = () => frame.locator('.md-page').evaluate((page) => page.getBoundingClientRect().width);
    const full = await measure();
    await viewSettings.press('Enter');
    await widths.getByRole('menuitemradio', { name: 'Standard', exact: true }).click();
    await frame.locator('body[data-page-width="normal"]').waitFor();
    const normal = await measure();
    await viewSettings.press('Enter');
    await widths.getByRole('menuitemradio', { name: 'Narrow', exact: true }).click();
    await frame.locator('body[data-page-width="narrow"]').waitFor();
    assert.ok(await measure() < normal);
    await viewSettings.press('Enter');
    await key('Home');
    await key('ArrowDown');
    await key('ArrowDown');
    await key('Enter');
    await frame.locator('body[data-page-width="wide"]').waitFor();
    const wide = await measure();
    assert.ok(Math.abs(wide - (normal + full) / 2) < 1, `Expected the midpoint. Content widths ${normal}, ${wide}, ${full}`);
    await until(async () => /"mdEditor\.pageWidth"\s*:\s*"wide"/.test(
      await fs.readFile(path.join(user, 'User', 'settings.json'), 'utf8')), 'Wide in VS Code User Settings');
    await viewSettings.press('Enter');
    assert.equal(await widths.getByRole('menuitemradio', { name: 'Wide', exact: true }).getAttribute('aria-checked'), 'true');
    await screenshot(frame, 'width-settings');
    await key('Escape');
    await (await titleAction('Show Markdown Source Beside')).click();
    await frame.locator('body.md-fit-pane[data-page-width="wide"]').waitFor();
    await viewSettings.click();
    const pageWidths = frame.getByRole('menu', { name: 'Page width' });
    await pageWidths.getByRole('menuitemradio', { name: 'Full', exact: true }).click();
    await frame.locator('body.md-fit-pane[data-page-width="full"]').waitFor();
    const splitFull = await measure();
    await viewSettings.click();
    await pageWidths.getByRole('menuitemradio', { name: 'Narrow', exact: true }).click();
    await frame.locator('body.md-fit-pane[data-page-width="narrow"]').waitFor();
    const splitNarrow = await measure();
    assert.ok(splitNarrow <= splitFull);
    assert.notEqual(await frame.locator('#editor').evaluate((page) => getComputedStyle(page).maxWidth), 'none');
    await viewSettings.click();
    await pageWidths.getByRole('menuitemradio', { name: 'Wide', exact: true }).click();
    await frame.locator('body.md-fit-pane[data-page-width="wide"]').waitFor();
    await until(async () => await tabs.count() === 2, 'both Word View and source tabs');
    await screenshot(frame, 'split-width');
    await tabs.last().click();
    await (await titleAction('Toggle netmedia.md / Text')).click();
    await titleAction('Show Markdown Source Beside');
    await closeTab(tabs.last());
    await frame.locator('body[data-page-width="wide"]:not(.md-fit-pane)').waitFor();
    assert.notEqual(await frame.locator('#editor').evaluate((page) => getComputedStyle(page).maxWidth), 'none');
    await until(async () => await tabs.count() === 1, 'one Word View tab');
    assert.equal(await fs.readFile(file, 'utf8'), source);
    await frame.getByText('Name', { exact: true }).click();
    await key('Shift+Tab');
    await caret('p', 'Before bold.');
    await frame.getByText('Qty', { exact: true }).click();
    await key('Tab');
    await caret('td', 'Alpha');
    await key('Shift+Tab');
    await caret('th', 'Qty');
    await frame.getByText('2', { exact: true }).click();
    await key('Tab');
    await checkRows([header, alpha, beta, ['', '']]);
    await frame.page().keyboard.insertText('Gamma');
    await key('Tab');
    await frame.page().keyboard.insertText('3');
    await checkRows([header, alpha, beta, ['Gamma', '3']]);
    await key(`${mod}+Enter`);
    await caret('p', 'After italic.');

    await frame.getByText('Beta', { exact: true }).hover();
    await frame.getByRole('button', { name: 'Row 2 actions', exact: true }).click();
    await frame.getByRole('menu', { name: 'Row 2', exact: true }).waitFor({ state: 'visible' });
    await key('Backspace');
    await checkRows([header, alpha, ['Gamma', '3']]);
    await key(`${mod}+z`);
    await checkRows([header, alpha, beta, ['Gamma', '3']]);
    await key(`${mod}+Shift+z`);
    await checkRows([header, alpha, ['Gamma', '3']]);

    await frame.getByText('Gamma', { exact: true }).click();
    await key('Shift+F10');
    const menu = frame.getByRole('menu', { name: 'Table actions' });
    // The context menu starts with column actions. Use its arrow navigation to reach Select row.
    const items = menu.locator('[role^="menuitem"]');
    const selectRow = menu.getByRole('menuitem', { name: 'Select row', exact: true });
    const selectRowId = await selectRow.getAttribute('id');
    for (let i = 0; i < await items.count(); i++) {
      if (await menu.getAttribute('aria-activedescendant') === selectRowId) break;
      await key('ArrowDown');
    }
    assert.equal(await menu.getAttribute('aria-activedescendant'), selectRowId);
    await key('Enter');
    await key('Delete');
    await checkRows([header, alpha]);
    await frame.getByText('Alpha', { exact: true }).hover();
    await frame.getByRole('button', { name: 'Row 1 actions', exact: true }).click();
    await key('Backspace');
    await checkRows([header]);
    await key(`${mod}+s`);
    await until(async () => {
      const saved = await fs.readFile(file, 'utf8');
      return saved.endsWith('\n' + tail)
        && /^Before \*\*bold\*\*\.\n\n\| *Name *\| *Qty *\|\n\| *:-+ *\| *-+: *\|\n\nAfter \*italic\*\.\n$/.test(saved.slice(0, -tail.length - 1));
    }, 'saved aligned header and untouched surrounding Markdown');

    await closeTab(tabs.first());
    await tabs.waitFor({ state: 'hidden' });
    await key(`${mod}+Shift+t`);
    frame = await editorFrame();
    await frame.locator('body[data-page-width="wide"]').waitFor();
    await checkRows([header]);
    await frame.getByText('Name', { exact: true }).hover();
    await frame.getByRole('button', { name: 'Header row actions' }).click();
    await key('Escape');
    assert.equal(await rows().locator('.selectedCell').count(), 2);
    await frame.getByText('EndCell', { exact: true }).click({ button: 'right' });
    const reopenedMenu = frame.getByRole('menu', { name: 'Table actions' });
    await reopenedMenu.waitFor();
    await key('End');
    const lastAction = await reopenedMenu.getByRole('menuitem', { name: 'Block options…', exact: true }).getAttribute('id');
    assert.equal(await reopenedMenu.getAttribute('aria-activedescendant'), lastAction);
    await key('Home');
    const firstAction = await reopenedMenu.getByRole('menuitem', { name: /Insert left/ }).getAttribute('id');
    assert.equal(await reopenedMenu.getAttribute('aria-activedescendant'), firstAction);
    await screenshot(frame, 'table-context');
    await key('Enter');
    assert.equal(await frame.locator('.ProseMirror table').last().locator('th').count(), 2);
    await checkRows([header]);
    await key(`${mod}+z`);
    assert.equal(await frame.locator('.ProseMirror table').last().locator('th').count(), 1);
    await frame.getByText('EndCell', { exact: true }).click();
    await key(`${mod}+Enter`);
    await frame.page().keyboard.insertText('After the last table.');
    await caret('p', 'After the last table.');
    assert.equal(await frame.getByText('EndCell', { exact: true }).count(), 1);
    await key('Enter');
    await frame.locator('.ProseMirror').evaluate((editor) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'Item\tQty\nZebra\t10\nAnt\t2');
      editor.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
    const pasted = frame.locator('.ProseMirror table').last();
    const item = pasted.getByRole('columnheader', { name: 'Item' });
    await item.click({ button: 'right' });
    await reopenedMenu.getByRole('menuitem', { name: 'Sort A → Z' }).click();
    assert.deepEqual((await pasted.getByRole('cell').allTextContents()).map((text) => text.trim()), ['Ant', '2', 'Zebra', '10']);
    await item.click({ button: 'right' });
    await reopenedMenu.getByRole('menuitemcheckbox', { name: 'Center', exact: true }).click();
    await key('Shift+F10');
    assert.equal(await reopenedMenu.getByRole('menuitemcheckbox', { name: 'Center', exact: true }).getAttribute('aria-checked'), 'true');
    await key('Escape');
    console.log('Passed width settings: persistent button, keyboard, exact midpoint, user override, split layout, and reopen');
    console.log('Passed tables: navigation, append, leave, grip and keyboard deletion, undo/redo, save/reopen, right-click targeting, paste, sort, and alignment');
    await mermaidJourney(frame, key, file);
    await until(async () => await tabs.count() === 2, 'Word View and Mermaid source tabs');
    await closeTab(tabs.last());
    await until(async () => await tabs.count() === 1, 'source tab closed');
    await closeTab(tabs.first());
    await tabs.waitFor({ state: 'hidden' });
    await key(`${mod}+Shift+t`);
    frame = await editorFrame();
    await frame.locator('.md-mermaid-block .md-preview-artwork g.node').filter({ hasText: 'Publish release' }).waitFor();
    await frame.locator('body[data-page-width="wide"]').waitFor();
    console.log('Passed reopening the saved Mermaid diagram at the selected width');
  } finally {
    await browser?.close();
    app.kill();
    await Promise.race([closed, delay(5000)]);
    await fs.rm(tmp, { recursive: true, force: true });
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });
