import { fence, otherKinds } from './mermaidFixtures.mts';
import {
  artwork, artworkSelector, blockSelector, canvas, done, drag, edges, edit, editAt,
  insertTemplate, load, messages, point, type Point, rename, save, screenshots,
  selectConnector, shape, source,
} from './mermaidJourneySupport.mts';
import assert from 'node:assert/strict';
import type { Locator, Page } from 'playwright-core';

export async function creationJourney(page: Page) {
  await load(page, '');
  await insertTemplate(page, 'Diagram', 'diagram');
  const block = page.locator(blockSelector);
  await shape(block, /^First step$/).waitFor();
  const created = await editAt(page, 1);
  assert.match(created, /flowchart TD[\s\S]+First step/);

  await canvas(block).focus();
  await page.keyboard.press('F2');
  await rename(block).fill('Cancelled name');
  await page.keyboard.press('Escape');
  await rename(block).waitFor({ state: 'detached' });
  await save(page);
  assert.equal((await messages(page, 'edit')).length, 1, 'Escape cancels the rename');

  await canvas(block).focus();
  await page.keyboard.press('a');
  await rename(block).waitFor();
  const added = await editAt(page, 2);
  assert.match(added, /New step/);
  await rename(block).fill('Ship release');
  await save(page);
  const named = await editAt(page, 3);
  const saveEvents = await messages(page, 'edit', 'saveDocument');
  assert.deepEqual(saveEvents.slice(-2).map(message => message.type), ['edit', 'saveDocument'], 'Save flushes the active rename before notifying VS Code');
  assert.equal(named, added.replace('New step', 'Ship release'), 'Rename edits only the intended label');
  await shape(block, /^Ship release$/).waitFor();

  const firstEdgeCount = await edges(block).count();
  await shape(block, /^Ship release$/).click();
  await canvas(block).focus();
  await page.keyboard.press('c');
  await shape(block, /^End$/).click();
  await editAt(page, 4);
  await page.waitForFunction(({ count, selector }) => document.querySelectorAll(selector).length === count, {
    count: firstEdgeCount + 1, selector: blockSelector + ' ' + artworkSelector + ' path.flowchart-link',
  });

  await selectConnector(page, edges(block).first());
  const grip = block.locator('[data-diagram-grip="bend"]');
  await grip.waitFor();
  const bend = await point(grip);
  await drag(page, bend, { x: bend.x + 30, y: bend.y + 30 });
  const bent = await editAt(page, 5);

  const node = shape(block, /^First step$/);
  const start = await point(node);
  let released: Point | undefined;
  await drag(page, start, { x: start.x + 12, y: start.y + 20 }, async () => {
    released = await point(node);
    assert.ok(Math.hypot(released.x - start.x, released.y - start.y) >= 8, 'The node tracks the pointer before release');
  });
  const moved = await editAt(page, 6);
  const committed = await point(node);
  assert.ok(released);
  assert.ok(Math.hypot(committed.x - released.x, committed.y - released.y) <= 2, 'Release keeps the dragged node in place when it fits');

  await canvas(block).focus();
  await page.keyboard.press('Control+z');
  assert.equal(await editAt(page, 7), bent, 'One undo restores the complete previous Markdown');
  await page.keyboard.press('Control+Shift+z');
  assert.equal(await editAt(page, 8), moved, 'Redo restores the exact edit');
  await done(block).click();
  await edit(block).click();
  await shape(block, /^Ship release$/).waitFor();
  await done(block).click();
  await save(page);
  assert.equal((await messages(page, 'edit')).length, 8, 'Done and reopen preserve the saved edit');
}

async function replaceInSource(page: Page, block: Locator, oldText: string, newText: string) {
  await block.locator('pre > code').evaluate((code, oldText) => {
    const start = (code.textContent ?? '').indexOf(oldText);
    if (start < 0) throw new Error('Could not locate source text ' + oldText);
    const end = start + oldText.length;
    const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT);
    let offset = 0;
    let anchor: Node | undefined;
    let anchorOffset = 0;
    let text: Node | null;
    while ((text = walker.nextNode())) {
      const next = offset + (text as Text).length;
      if (!anchor && start < next) {
        anchor = text;
        anchorOffset = start - offset;
      }
      if (anchor && end <= next) {
        document.getSelection()!.setBaseAndExtent(anchor, anchorOffset, text, end - offset);
        return;
      }
      offset = next;
    }
    throw new Error('Could not select source text ' + oldText);
  }, oldText);
  await page.keyboard.insertText(newText);
}

export async function recoveryJourney(page: Page) {
  const broken = 'flowchart LR\n  Alpha --> Beta\n  broken[';
  const fixed = 'flowchart LR\n  Alpha --> Beta\n  broken["Recovered"]';
  const markdown = ['# Mixed diagrams', fence(broken), ...otherKinds.map(fence), 'Tail text.'].join('\n\n') + '\n';
  await load(page, markdown);
  const blocks = page.locator(blockSelector);
  const block = blocks.first();
  await block.locator('.md-preview-msg:not([hidden])').waitFor();
  assert.equal(await source(block).isVisible(), true, 'Invalid first render offers Source');
  await source(block).click();
  await page.waitForFunction(() => window.diagramJourneyMessages.some((m) => m.type === 'showSource'));
  assert.equal(await block.evaluate((b) => b.classList.contains('editing')), false, 'Source never opens the block in the page');
  await load(page, markdown.replace(broken, fixed), 101); // fixed in the document source
  await shape(block, /^Recovered$/).waitFor();
  const lastGood = await artwork(block).elementHandle();
  try {
    await load(page, markdown, 102); // broken again
    await block.locator('.md-preview-stale-label:not([hidden])').waitFor();
    assert.equal(await lastGood.evaluate(svg => svg.isConnected), true, 'A parse failure keeps the last good SVG in place');
    await screenshots(page, 'source-recovery');
    await load(page, markdown.replace(broken, fixed), 103);
    await block.locator('.md-preview-stale-label').waitFor({ state: 'hidden' });
    for (let i = 0; i <= otherKinds.length; i++) await artwork(blocks.nth(i)).waitFor();
    assert.equal((await messages(page, 'edit')).length, 0, 'Viewing and recovering a mixed document never writes');
  } finally {
    await lastGood.dispose();
  }
}

export async function sourceStarterJourney(page: Page) {
  await load(page, '');
  await insertTemplate(page, 'Diagram: Sequence', 'sequence');
  const block = page.locator(blockSelector);
  await artwork(block).waitFor();
  assert.equal(await canvas(block).count(), 0, 'The sequence starter has no visual editor');
  assert.equal(await block.evaluate((b) => b.classList.contains('editing')), false, 'The starter is not opened inside the page');
  await page.waitForFunction(() => window.diagramJourneyMessages.some((m) => m.type === 'showSource'));
  assert.match(await editAt(page, 1), /sequenceDiagram/);
  await save(page);
  assert.equal((await messages(page, 'edit')).length, 1, 'The entire starter is one insertion');
}
