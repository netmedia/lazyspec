import { DEFAULT_SETTINGS } from '../../src/protocol.ts';
import { fence, wide } from './mermaidFixtures.mts';
import {
  artwork, blockSelector, canvas, drag, edit, editAt, focused, load, messages, point,
  screenshots, shape,
} from './mermaidJourneySupport.mts';
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';

export async function tallNavigation(page: Page, editor: boolean) {
  const long = 'flowchart TD\n' + Array.from({ length: 26 }, (_, i) => `  Step${i + 1} --> Step${i + 2}`).join('\n');
  await load(page, '# Tall diagram\n\n' + fence(long) + '\n\nAfter the diagram.');
  const block = page.locator(blockSelector);
  await shape(block, /^Step27$/).waitFor({ state: 'attached' });
  const map = block.locator('.md-diagram-minimap');
  await map.waitFor();
  const rect = (await map.boundingBox())!;
  assert.ok(rect.y >= 0 && rect.y + rect.height <= page.viewportSize()!.height);
  await map.click({ position: { x: rect.width / 2, y: rect.height * 0.75 } });
  if (!editor) {
    await page.waitForFunction(() => window.scrollY > 250);
    await page.mouse.move(page.viewportSize()!.width / 2, 280);
    await page.mouse.wheel(0, 100);
    await page.waitForFunction(() => {
      const actions = document.querySelector<HTMLElement>('.md-preview-actions[data-docked]');
      return document.body.hasAttribute('data-md-page-scrolling') && actions
        && getComputedStyle(actions).opacity === '0' && getComputedStyle(actions).pointerEvents === 'none';
    });
    await page.waitForFunction(() => {
      const actions = document.querySelector<HTMLElement>('.md-preview-actions');
      const button = actions?.querySelector('.md-preview-edit')?.getBoundingClientRect();
      return actions?.hasAttribute('data-docked') && button && button.top >= 0 && button.bottom < 110 && getComputedStyle(actions).opacity === '1';
    });
    await screenshots(page, 'tall-preview-edit-and-minimap');
    await edit(block).click();
    await canvas(block).waitFor();
  } else {
    await page.waitForFunction(() => document.querySelector('.md-dg-canvas')!.scrollTop > 250);
    await canvas(block).evaluate(el => el.scrollTo(0, 0));
    await shape(block, /^Step2$/).click();
    const properties = block.getByRole('button', { name: 'Selection properties' });
    const panel = block.locator('.md-dg-inspector:not([hidden])');
    await properties.click();
    await panel.waitFor();
    await canvas(block).focus();
    const add = block.getByRole('button', { name: 'Add a step after Step2' });
    await add.waitFor();
    const [nodeBox, addBox] = await Promise.all([shape(block, /^Step2$/).boundingBox(), add.boundingBox()]);
    assert.ok(nodeBox && addBox && addBox.x >= nodeBox.x + nodeBox.width, 'A connected vertical step adds from the flank');
    await page.keyboard.down('Space');
    const at = (await canvas(block).boundingBox())!;
    await page.mouse.move(at.x + at.width / 3, at.y + 120);
    await page.mouse.down();
    await page.mouse.move(at.x + at.width / 3, at.y + 70);
    await page.mouse.up();
    await page.keyboard.up('Space');
    await panel.waitFor({ state: 'hidden' });
    await properties.click();
    await panel.waitFor();
    await panel.getByRole('textbox', { name: 'Label', exact: true }).focus();
    await screenshots(page, 'super-edit-properties-minimap');
    assert.equal((await messages(page, 'edit')).length, 0, 'Navigation and selection do not write');
  }
}

export async function auditFixesJourney(page: Page) {
  const set = async (uiSize: number) => {
    await page.evaluate(settings => window.dispatchEvent(new MessageEvent('message', { data: { type: 'settings', settings } })), {
      ...DEFAULT_SETTINGS, uiSize, diagramEditor: 'inline',
    });
  };
  const present = (control: Locator) => control.evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
  });
  await load(page, '# Audit fixes\n\n' + fence(wide));
  const block = page.locator(blockSelector);
  await artwork(block).waitFor();
  await page.setViewportSize({ width: 214, height: 377 });
  await set(28);
  const more = page.getByRole('button', { name: 'More diagram actions' }).first();
  const diagramZoom = block.getByRole('button', { name: 'Zoom diagram', exact: true });
  await more.waitFor();
  assert.ok(await present(more) && await present(edit(block)) && await present(diagramZoom));
  await more.click();
  const overflow = page.getByRole('dialog', { name: 'More diagram actions' });
  for (const name of ['Source', 'Zoom out', 'Fit diagram', 'Copy diagram as image']) {
    assert.ok(await present(overflow.getByRole('button', { name, exact: true })), name);
  }
  await more.click();
  await overflow.waitFor({ state: 'hidden' });
  await dialogControlCheck();
  await page.setViewportSize({ width: 1500, height: 900 });
  await set(0);
  await more.waitFor({ state: 'hidden' });
  await page.setViewportSize({ width: 520, height: 680 });
  await page.waitForFunction(() => {
    const svg = document.querySelector<SVGSVGElement>('.md-preview-artwork > svg');
    const label = document.querySelector('.md-preview-actions .md-diagram-percent');
    return svg && label && label.textContent === Math.round(svg.getBoundingClientRect().width / svg.viewBox.baseVal.width * 100) + '%';
  });
  assert.equal((await messages(page, 'edit')).length, 0);

  async function dialogControlCheck() {
    await page.setViewportSize({ width: 320, height: 420 });
    await diagramZoom.click();
    const viewer = page.getByRole('dialog', { name: 'Mermaid diagram' });
    const close = viewer.getByRole('button', { name: 'Close diagram' });
    assert.ok(await present(close));
    const docked = await viewer.locator('.md-diagram-controls').boundingBox();
    assert.ok(docked && docked.height <= 72, 'The viewer toolbar keeps the drawing space');
    await page.keyboard.press('Control+f');
    const find = overflow.getByRole('searchbox', { name: 'Find a step' });
    await find.waitFor();
    assert.ok(await focused(find));
    await find.fill('client');
    await find.press('Control+f');
    assert.deepEqual(await find.evaluate(el => [(el as HTMLInputElement).selectionStart, (el as HTMLInputElement).selectionEnd]), [0, 6]);
    await overflow.getByRole('button', { name: 'Preview in Print colours' }).click();
    await page.waitForFunction(() => document.querySelector('[data-palette="print"]')?.getAttribute('aria-pressed') === 'true');
    await page.keyboard.press('Escape');
    await overflow.waitFor({ state: 'hidden' });
    await close.click();
    await viewer.waitFor({ state: 'hidden' });
    assert.ok(await focused(diagramZoom));
  }
}

export async function responsiveFocusJourney(page: Page) {
  await load(page, '# Focus during resize\n\n' + fence(wide));
  const block = page.locator(blockSelector);
  await artwork(block).waitFor();
  await page.setViewportSize({ width: 214, height: 450 });
  const more = block.getByRole('button', { name: 'More diagram actions' });
  const zoom = block.getByRole('button', { name: 'Zoom diagram' });
  await more.focus();
  await page.setViewportSize({ width: 1380, height: 850 });
  await more.waitFor({ state: 'hidden' });
  assert.ok(await focused(zoom), 'Closing overflow on resize keeps focus on a visible action');
  await zoom.press('Enter');
  const viewer = page.getByRole('dialog', { name: 'Mermaid diagram' });
  const find = viewer.getByRole('searchbox', { name: 'Find a step' });
  await find.fill('request');
  await page.setViewportSize({ width: 320, height: 420 });
  const viewerMore = viewer.getByRole('button', { name: 'More diagram actions' });
  await viewerMore.waitFor();
  assert.ok(await focused(viewerMore), 'When Find folds, its visible launcher retains focus');
  await page.keyboard.press('Control+f');
  assert.ok(await focused(find));
  assert.equal(await find.inputValue(), 'request');
  await page.setViewportSize({ width: 1380, height: 850 });
  await viewerMore.waitFor({ state: 'hidden' });
  assert.ok(await focused(find), 'When Find returns to the main row, it retains focus');
}

export async function auditEditorFixesJourney(page: Page) {
  const source = 'flowchart LR\nA["Prepare"] --> B["Release"]\nC{"Check?"} -->|Yes| D["Validate"]';
  await load(page, '# Edit audit\n\n' + fence(source));
  const block = page.locator(blockSelector);
  const c = canvas(block);
  await artwork(block).waitFor();
  await c.focus();
  await page.keyboard.press('Control+k');
  const command = block.getByRole('combobox', { name: 'Command' });
  await command.fill('trace Release');
  await command.press('Enter');
  assert.ok(await focused(c));
  const step = artwork(block).locator('g.node.md-dg-sel');
  assert.equal(await step.textContent(), 'Release');
  await c.press('=');
  await c.press('=');
  const properties = block.getByRole('button', { name: 'Selection properties' });
  if (!await properties.isVisible()) await block.getByRole('button', { name: 'More diagram controls' }).click();
  await properties.click();
  const sidebar = block.locator('.md-dg-inspector:not([hidden])');
  await sidebar.waitFor();
  const [panel, drawing] = await Promise.all([sidebar.boundingBox(), c.boundingBox()]);
  assert.ok(panel && drawing && panel.y >= drawing.y + drawing.height - 2, 'Properties has its own space below the canvas');
  assert.ok(await step.evaluate(el => {
    const box = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }), 'Properties leaves the selected node clickable');
  await page.setViewportSize({ width: 1160, height: 750 });
  await page.waitForFunction(() => {
    const v = document.querySelector('.md-dg-canvas')?.getBoundingClientRect();
    const p = document.querySelector('.md-dg-inspector:not([hidden])')?.getBoundingClientRect();
    return v && p && v.right <= p.left + 2;
  });
  assert.equal(await step.textContent(), 'Release', 'Switching to the docked layout retains selection');
  assert.ok(await step.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
  }), 'Docked Properties leaves the selected step clickable');
  await c.press('Control+k');
  await command.fill('trace Release');
  await load(page, '# Edit audit\n\n' + fence(source.replace('Release', 'Publish')), 101);
  await command.waitFor({ state: 'hidden' });
  assert.equal((await messages(page, 'edit')).length, 0);
}

export async function auditWordsJourney(page: Page) {
  await load(page, '# Start blank\n\n' + fence('flowchart TD'));
  const block = page.locator(blockSelector), c = canvas(block);
  const launch = block.getByRole('button', { name: 'Write the steps as text, one per line' });
  await launch.click();
  const words = block.getByRole('textbox', { name: 'Steps, one per line' });
  await words.fill('Draft step');
  await words.press('Escape');
  assert.ok(await focused(c));
  await launch.click();
  assert.equal(await words.inputValue(), 'Draft step');
  await load(page, '# Start blank\n\n' + fence('flowchart TD\nA --> B'), 101);
  await words.waitFor({ state: 'hidden' });
  await launch.waitFor({ state: 'hidden' });
  await load(page, '# Start blank\n\n' + fence('flowchart TD'), 102);
  await launch.waitFor();
  await launch.click();
  assert.equal(await words.inputValue(), 'Draft step');

  assert.equal((await messages(page, 'edit')).length, 0);
}

export async function groupedDirectionJourney(page: Page) {
  const source = `flowchart TB
%% md-diagram-layout-v1 {"nodes":[["A",95,140],["B",95,220],["C",95,550],["D",95,630]],"bends":[["handoff",95,400]]}
  subgraph catalog["Reusable catalog"]
    A["Actuals"] --> B["Calibrate"]
  end
  subgraph verify["Verify changes"]
    C["Inspect"] --> D["Report"]
  end
  B handoff@--> C
  style catalog fill:#eee4f6,stroke:#744694
  style verify fill:#dcefe8,stroke:#366c4c`;
  await load(page, '# Grouped workflow\n\n' + fence(source));
  const block = page.locator(blockSelector);
  const horizontal = block.getByRole('button', { name: 'Left to right' });
  const vertical = block.getByRole('button', { name: 'Top to bottom' });
  const drawing = artwork(block);
  await drawing.waitFor();
  await horizontal.click();
  const changed = await editAt(page, 1);
  assert.ok(changed.includes(fence(source.replace('flowchart TB', 'flowchart LR').replace(/^%% md-diagram-layout-v1 .+\n/m, ''))));
  const groups = () => drawing.evaluate(svg => {
    const box = (selector: string) => svg.querySelector(selector)!.getBoundingClientRect();
    return {
      first: box('g.cluster[id$="catalog"] > rect').toJSON(),
      second: box('g.cluster[id$="verify"] > rect').toJSON(),
      a: box('g.node[id*="-A-"]').toJSON(),
      b: box('g.node[id*="-B-"]').toJSON(),
      c: box('g.node[id*="-C-"]').toJSON(),
      d: box('g.node[id*="-D-"]').toJSON(),
    };
  });
  await page.waitForFunction(() => {
    const first = document.querySelector('g.node[id*="-A-"]')?.getBoundingClientRect();
    const last = document.querySelector('g.node[id*="-D-"]')?.getBoundingClientRect();
    return first && last && last.left - first.left > 160;
  });
  const lr = await groups();
  assert.ok(lr.first.right < lr.second.left, 'Sibling groups must separate in the horizontal layout');
  assert.ok(lr.first.left < lr.a.left && lr.first.right > lr.b.right && lr.second.left < lr.c.left && lr.second.right > lr.d.right);
  await page.keyboard.press('Control+z');
  assert.ok((await editAt(page, 2)).includes(fence(source)), 'Undo restores direction, node positions and bends together');
  await vertical.click(); // TB and TD are equivalent.
  assert.equal((await messages(page, 'edit')).length, 2, 'The selected direction preserves manual layout');
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await editAt(page, 3), changed);
  await vertical.click();
  assert.match(await editAt(page, 4), /flowchart TD/);
  await page.waitForFunction(() => {
    const first = document.querySelector('g.cluster[id$="catalog"] > rect')?.getBoundingClientRect();
    const second = document.querySelector('g.cluster[id$="verify"] > rect')?.getBoundingClientRect();
    return first && second && first.bottom < second.top;
  });
}

export async function arrangeJourney(page: Page, label: string) {
  const source = `flowchart TD
%% md-diagram-layout-v1 {"nodes":[["A",105,105],["B",230,200],["C",145,325],["D",500,325]],"bends":[["inside",168,144]]}
A["Read report"] inside@--> B["Check"]
B --> C["Summarize results"]
C --> D["Publish"]
%% Preserve this line`;
  await load(page, '# Arrange workflow\n\n' + fence(source));
  const block = page.locator(blockSelector);
  const drawing = artwork(block);
  await drawing.waitFor();
  const arrange = block.getByRole('button', { name: 'Arrange selection', exact: true });
  const more = block.getByRole('button', { name: 'More diagram controls' });
  const menu = async () => {
    if (!(await arrange.isVisible())) await more.click();
    await arrange.click();
    return block.getByRole('dialog', { name: 'Arrange selection' });
  };
  const a = shape(block, 'Read report'), b = shape(block, 'Check'), c = shape(block, 'Summarize results');
  await a.click();
  await b.click({ modifiers: ['Shift'] });
  await c.click({ modifiers: ['Shift'] });
  const toolbar = await block.locator('.md-dg-bar').boundingBox();
  assert.ok(toolbar && toolbar.height <= 42, 'Arrange shares the existing one-row toolbar');
  await (await menu()).getByRole('button', { name: 'Distribute vertically' }).click();
  const spaced = await editAt(page, 1);
  assert.match(spaced, /"B",230,215/);
  await (await menu()).getByRole('button', { name: 'Align left', exact: true }).click();
  assert.match(await editAt(page, 2), /%% Preserve this line/);
  const beforeGroup = await menu();
  await beforeGroup.getByRole('textbox', { name: 'Group name' }).fill('Review');
  await beforeGroup.getByRole('button', { name: 'Group selection' }).click();
  const grouped = await editAt(page, 3);
  assert.match(grouped, /subgraph review \["Review"\]/);
  assert.match(grouped, /A inside@--> B/);
  const title = drawing.locator('g.cluster[id$="review"] > .cluster-label');
  await title.waitFor();
  const frame = title.locator('..').locator(':scope > rect');
  const old = await frame.boundingBox();
  const from = await point(title);
  const first = await point(a);
  await drag(page, from, { x: from.x + 38, y: from.y + 25 }, async () => {
    const moved = await frame.boundingBox();
    const step = await point(a);
    assert.ok(old && moved && moved.x > old.x + 25 && moved.y > old.y + 15, 'The frame moves with the title');
    assert.ok(step.x > first.x + 25 && step.y > first.y + 15, 'Members move during the drag');
    const gap = (await title.boundingBox())!.y - moved.y;
    assert.ok(gap >= 4, 'The moved title retains an inset');
  });
  const dragged = await editAt(page, 4);
  assert.ok(!dragged.includes('"inside",168,144'), 'The internal manual bend moves with its steps');
  await a.waitFor();
  const zoomBefore = await block.locator('.md-dg-canvas').evaluate(element => element.querySelector('svg')?.style.width);
  await canvas(block).focus();
  await page.keyboard.press('Shift+Digit2');
  await page.waitForFunction(old => document.querySelector<SVGSVGElement>('.md-dg-canvas .md-preview-artwork > svg')?.style.width !== old, zoomBefore);
  assert.equal((await messages(page, 'edit')).length, 4, 'Fit selection is view-only');
  await page.keyboard.press('0');
  await a.click();
  const aligned = await point(a);
  await drag(page, aligned, { x: aligned.x + 3, y: aligned.y + 16 }, async () => {
    assert.ok(await block.locator('.md-dg-guides > i').count(), 'A nearby aligned edge attracts a snap guide');
    assert.ok(Math.abs((await point(a)).x - aligned.x) < 1, 'The guide snaps the moving edge into alignment');
    await page.keyboard.press('Escape');
  });
  assert.equal((await messages(page, 'edit')).length, 4, 'Canceling a snap drag is view-only');
  await block.getByRole('button', { name: 'Choose the symbol to add after Read report' }).click();
  const right = block.getByRole('button', { name: 'Add process right', exact: true });
  await right.focus();
  await block.locator('.md-dg-place-ghost').waitFor();
  await screenshots(page, `arrange-${label}`);
  assert.equal((await messages(page, 'edit')).length, 4, 'Previewing placement is view-only');
  await right.press('Enter');
  const placed = await editAt(page, 5);
  assert.match(placed, /A --> new_step/);
  assert.match(placed, /subgraph review \["Review"\][\s\S]+new_step\["New step"\]/);
}
