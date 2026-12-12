import { fence, tall, wide } from './mermaidFixtures.mts';
import {
  activeSelector, align, artwork, artworkSelector, blockSelector, canvas, done, edit,
  editAt, focused, geometry, load, messages, rename, save, screenshots, shape,
  source,
} from './mermaidJourneySupport.mts';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';

export async function tabHandoffJourney(page: Page) {
  await load(page, '# Opening workflow\n\n' + fence('flowchart TD\nA["Receive"] --> B["Review"]'));
  const block = page.locator(blockSelector);
  await block.locator('.md-dg-bar').waitFor();
  await block.getByText('Rendering diagram…', { exact: true }).waitFor();
  assert.equal(await artwork(block).count(), 0, 'The editor frame precedes the cold renderer');
  const viewport = canvas(block);
  await viewport.waitFor();
  assert.ok(await focused(viewport));
  assert.equal(await viewport.evaluate(el => getComputedStyle(el).outlineStyle), 'none');
  await page.evaluate(() => (window as unknown as { releaseDiagramRenderer: () => void }).releaseDiagramRenderer());
  await shape(block, 'Receive').waitFor();
  await block.getByText('Rendering diagram…', { exact: true }).waitFor({ state: 'hidden' });
  const svg = await artwork(block).elementHandle();
  const before = await geometry(block);
  const source = block.getByRole('button', { name: 'Edit the diagram source' });
  if (!await source.isVisible()) await block.getByRole('button', { name: 'More diagram controls' }).click();
  await source.click();
  await page.waitForFunction(() => window.diagramJourneyMessages.some(message => message.type === 'showSource'));
  assert.deepEqual(await geometry(block), before, 'Source keeps the mounted editor and artwork');
  assert.ok(await svg?.evaluate(node => node.isConnected));
  assert.equal((await messages(page, 'edit')).length, 0, 'Opening the tab and Source are view-only');
  const step = shape(block, 'Receive');
  const beforeSelection = await geometry(block);
  await step.click();
  assert.deepEqual(await geometry(block), beforeSelection, 'Selecting a step leaves the tab canvas in place');
  assert.equal(await block.locator('.md-dg-inspector:not([hidden])').count(), 0);
  await step.dblclick();
  await rename(block).fill('Receive request');
  await done(block).evaluate(button => (button as HTMLButtonElement).click());
  await page.waitForFunction(() => window.diagramJourneyMessages.some(message => message.type === 'closeDiagramTab'));
  const sent = await messages(page, 'edit', 'closeDiagramTab');
  assert.deepEqual(sent.map(message => message.type), ['edit', 'closeDiagramTab'], 'Done flushes the last edit before asking the host to close');
  assert.match(sent[0].type === 'edit' ? sent[0].markdown : '', /Receive request/);
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  assert.equal(await block.locator('.md-dg-bar').count(), 1, 'Done leaves the editor in place until the host closes the tab');
}

export async function invalidTabHandoffJourney(page: Page) {
  await load(page, '# Invalid workflow\n\n' + fence('flowchart TD\nA -->|broken'));
  const block = page.locator(blockSelector);
  await page.evaluate(() => (window as unknown as { releaseDiagramRenderer: () => void }).releaseDiagramRenderer());
  await block.locator('.md-preview-diagnostics').waitFor();
  await page.mouse.move(0, 0);
  await page.waitForFunction(() => {
    const bar = document.querySelector('.md-preview-actions');
    return bar && getComputedStyle(bar).opacity === '1';
  });
  assert.ok(await source(block).isVisible(), 'An invalid tab has a visible Source recovery action');
  assert.equal(await block.locator('.md-dg-bar').count(), 0);
}

export async function designerJourney(page: Page, label: string) {
  const block = page.locator('.md-super-edit');
  const toolbar = block.locator('.md-dg-bar');
  const source = toolbar.getByRole('button', { name: 'Edit the diagram source' });
  await toolbar.waitFor();
  await block.locator('.md-dg-side').waitFor();
  assert.equal(await toolbar.locator('.md-dg-group-cap').count(), 0);
  const more = toolbar.getByRole('button', { name: 'More diagram controls', exact: true });
  const width = page.viewportSize()!.width;
  const checkRow = async () => {
    await page.waitForFunction(() => {
      const toolbar = document.querySelector('.md-super-edit .md-dg-bar');
      const done = toolbar?.querySelector('.md-dg-primary');
      return toolbar && done && done.getBoundingClientRect().right < toolbar.getBoundingClientRect().right;
    });
    const bar = (await toolbar.boundingBox())!;
    const finish = (await done(block).boundingBox())!;
    assert.ok(finish.x + finish.width < bar.x + bar.width, 'Done fits inside the toolbar');
    assert.ok(bar.height <= 42, 'Toolbar stays on one row');
    const fits = await toolbar.evaluate(el => {
      const bar = el.getBoundingClientRect();
      return [...el.querySelectorAll(':scope > :is(button, .md-dg-group)')].every(control => {
        if (getComputedStyle(control).visibility === 'hidden' || !control.getClientRects().length) return true;
        const box = control.getBoundingClientRect();
        return box.left >= bar.left && box.right <= bar.right && box.top >= bar.top && box.bottom <= bar.bottom;
      });
    });
    assert.ok(fits, 'All controls on the row are inside the toolbar');
  };
  await checkRow();
  await page.setViewportSize({ width: 320, height: 900 });
  await more.waitFor();
  await checkRow();
  await more.press('Enter');
  const overflow = page.getByRole('dialog', { name: 'More diagram controls' });
  await overflow.getByRole('group', { name: 'Lines' }).waitFor();
  await overflow.getByRole('group', { name: 'Step' }).waitFor();
  await block.locator('.md-dg-side-rail').waitFor();
  assert.ok(await overflow.getByRole('button', { name: 'Arrow line', exact: true }).evaluate(control => {
    const box = control.getBoundingClientRect();
    return control.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
  }), 'The Shapes rail must not cover the overflow controls');
  if (width === 650) await screenshots(page, 'designer-overflow-' + label);
  await page.keyboard.press('Escape');
  assert.equal(await focused(more), true);
  await page.setViewportSize({ width, height: 900 });
  await checkRow();
  assert.equal(await toolbar.locator('button[aria-label="Restore automatic layout and routes"]').isDisabled(), true);
  await screenshots(page, 'designer-' + label);

  assert.equal((await messages(page, 'edit')).length, 0, 'Opening the designer never writes');
  await shape(block, 'Draft').click();
  await page.keyboard.press('F2');
  await rename(block).fill('Prepare');
  await rename(block).press('Enter');
  assert.match(await editAt(page, 1), /Prepare/);
  await save(page);
  if (!await source.isVisible()) await more.click();
  await source.click();
  assert.equal((await messages(page, 'showSource')).length, 1);
  assert.equal((await messages(page, 'edit')).length, 1, 'Opening Source never writes');
  await done(block).click();
  assert.equal((await messages(page, 'closeDiagramTab')).length, 1);
}

export async function modeJourney(page: Page, label: string) {
  const markdown = [
    '# Imported diagrams', '', ...Array.from({ length: 9 }, () => 'Before the workflow.\n'),
    fence(wide), '', '## Between the diagrams', '', fence(tall), '', '## After the diagrams', '',
    ...Array.from({ length: 9 }, () => 'After the workflow.\n'),
  ].join('\n');
  await load(page, markdown);
  const [first, second] = [0, 1].map(index => page.locator(blockSelector).nth(index));
  await artwork(first).waitFor();
  await artwork(second).waitFor();
  const outline = page.getByRole('navigation', { name: 'Outline' });
  const outlineToggle = page.getByRole('button', { name: 'Outline', exact: true });
  const widePane = page.viewportSize()?.width === 1380;
  await outlineToggle.waitFor();
  await outline.waitFor({ state: 'hidden' });
  await align(first);
  await page.waitForFunction(() => !document.body.hasAttribute('data-md-page-scrolling'));
  const surface = first.locator('.md-preview-surface');
  const previewFrame = await surface.boundingBox();
  assert.ok(previewFrame);
  const center = await first.evaluate(block => {
    const x = (element: Element) => {
      const { left, width } = element.getBoundingClientRect();
      return left + width / 2;
    };
    return {
      diagram: x(block.querySelector('.md-preview-artwork > svg')!),
      surface: x(block.querySelector('.md-preview-surface')!),
      pane: document.documentElement.clientWidth / 2,
    };
  });
  assert.ok(Math.abs(center.diagram - center.pane) < 1);
  assert.ok(Math.abs(center.surface - center.pane) < 1);
  const before = await geometry(first);
  const initial = await artwork(first).elementHandle();
  const actions = first.locator('.md-preview-actions');
  const opacity = (expected: string) => page.waitForFunction(({ blockSelector, expected }) =>
    getComputedStyle(document.querySelector(blockSelector + ' .md-preview-actions')!).opacity === expected,
  { blockSelector, expected });
  try {
    await opacity('0');
    await artwork(first).hover();
    await opacity('1');
    const toolbarBox = (await actions.boundingBox())!;
    const paneWidth = page.viewportSize()!.width;
    const lastTool = (await first.getByRole('button', { name: 'Zoom diagram' }).boundingBox())!;
    assert.ok(Math.abs(toolbarBox.x + toolbarBox.width - lastTool.x - lastTool.width) <= 5, 'Preview tools share one compact cluster');
    assert.ok(lastTool.x + lastTool.width <= paneWidth - 12, 'The right margin keeps preview tools inside the pane');
    const documentEdge = await first.evaluate(block => block.closest('.ProseMirror')!.getBoundingClientRect().right);
    assert.ok(toolbarBox.x + toolbarBox.width >= documentEdge - 1, 'Preview tools reach the reading pane’s right margin');
    for (const [control, title] of [
      [source(first), 'Show the markdown of this document beside, at this diagram'],
      [edit(first), 'Edit diagram'],
      [first.getByRole('button', { name: 'Zoom diagram' }), 'Zoom diagram'],
    ] as const) {
      assert.equal(await control.getAttribute('title'), title);
      assert.equal(await control.locator('svg[aria-hidden="true"]').count(), 1);
    }
    if (label === '1380-light') await screenshots(page, 'diagram-actions');
    if (widePane) {
      await outlineToggle.click();
      await outline.waitFor();
      await artwork(first).hover();
      await opacity('0');
    }
    await page.mouse.move(0, 0);
    await opacity('0');
    await source(first).focus();
    assert.equal(await actions.evaluate(element => getComputedStyle(element).opacity), '1');
    await edit(first).focus();
    await initial.evaluate(svg => {
      const origin = svg.getBoundingClientRect();
      let frames = 0;
      const check = () => {
        const current = svg.getBoundingClientRect();
        const stable = svg.isConnected && ['x', 'y', 'width', 'height'].every(key => {
          const axis = key as 'x' | 'y' | 'width' | 'height';
          return Math.abs(current[axis] - origin[axis]) < 1;
        });
        if (!stable) svg.setAttribute('data-test-shift', 'true');
        if (++frames < 6) requestAnimationFrame(check);
        else svg.setAttribute('data-test-sampled', 'true');
      };
      requestAnimationFrame(check);
    });
    await page.keyboard.press('Enter');
    await canvas(first).waitFor();
    await first.locator('svg[data-test-sampled]').waitFor({ state: 'attached' });
    assert.equal(await initial.getAttribute('data-test-shift'), null, 'No intervening frame shifts the drawing');
    assert.equal(await focused(canvas(first)), true, 'Keyboard opens and focuses visual editing');
    assert.equal(await canvas(first).evaluate(el => getComputedStyle(el).outlineStyle), 'none');
    assert.equal(await first.locator('.md-dg-bar').evaluate(el => getComputedStyle(el, '::after').borderBottomWidth), '2px');
    assert.equal(await initial.evaluate(svg => svg.isConnected), true, 'Editing keeps the original SVG');
    assert.deepEqual(await geometry(first), before, 'Entry preserves the drawing and scroll');
    const toolbar = await first.locator('.md-dg-bar').boundingBox();
    assert.ok(toolbar);
    assert.ok(Math.abs(toolbar.x + toolbar.width / 2 - center.pane) < 1);
    const editFrame = await surface.boundingBox();
    assert.ok(editFrame);
    if (widePane) assert.ok(editFrame.width > previewFrame.width + 200, 'Editing reclaims the sidebar width');
    await outline.waitFor({ state: 'hidden' });
    await outlineToggle.focus();
    await page.keyboard.press('Enter');
    await outline.waitFor();
    assert.ok(await outline.evaluate(element => element.classList.contains('md-outline-pop')));
    assert.deepEqual(await surface.boundingBox(), editFrame, 'The Outline popover leaves the editing frame in place');
    await page.keyboard.press('Escape');
    await outline.waitFor({ state: 'hidden' });
    assert.equal(await focused(outlineToggle), true);
    await canvas(first).focus();

    await page.keyboard.press('ArrowDown');
    assert.deepEqual(await geometry(first), before, 'Selection preserves the drawing and scroll');
    if (widePane) {
      const [drawing, inspector] = await Promise.all([
        artwork(first).boundingBox(),
        first.locator('.md-dg-inspector').boundingBox(),
      ]);
      assert.ok(drawing && inspector, 'The selected diagram has a visible inspector');
      assert.ok(inspector.y >= drawing.y + drawing.height, 'The inspector sits below a short diagram when space allows');
    }
    await screenshots(page, 'selected-' + label);
    await page.keyboard.press('Tab');
    assert.equal(await focused(canvas(first)), false, 'Tab navigates to the next control');
    await save(page);
    assert.equal((await messages(page, 'edit')).length, 0, 'Mode, selection and Tab do not write');

    await canvas(first).focus();
    await page.keyboard.press('Escape');
    await canvas(first).waitFor();
    await page.keyboard.press('Escape');
    await canvas(first).waitFor({ state: 'detached' });
    assert.equal(await focused(edit(first)), true, 'Escape returns focus to Edit diagram');
    assert.deepEqual(await geometry(first), before, 'Exit preserves the drawing and scroll');
    assert.equal(await initial.evaluate(svg => svg.isConnected), true, 'Exit retains the original SVG');
    if (widePane) {
      await outline.waitFor({ state: 'hidden' });
      await outlineToggle.click();
      await outline.waitFor();
      assert.equal(await outline.evaluate(element => element.classList.contains('md-outline-pop')), false);
      await outline.getByRole('button', { name: 'Hide outline' }).click();

      const viewport = first.locator('.md-mermaid-render');
      await viewport.focus();
      for (let step = 0; step < 6; step++) await page.keyboard.press('=');
      const pan = await viewport.evaluate(element => {
        element.scrollLeft = 240;
        return element.scrollLeft;
      });
      assert.ok(pan > 100, 'The diagram is zoomed and panned');
      const zoomed = await geometry(first);
      await edit(first).focus();
      await page.keyboard.press('Enter');
      assert.deepEqual(await geometry(first), zoomed, 'The wider frame preserves zoomed and panned artwork');
      await canvas(first).focus();
      await page.keyboard.press('Escape');
      assert.deepEqual(await geometry(first), zoomed, 'Closing the frame preserves zoomed and panned artwork');
      await viewport.focus();
      await page.keyboard.press('0');
    }

    await edit(first).click();
    await align(second);
    await edit(second).click();
    assert.equal(await page.locator(activeSelector).count(), 1, 'An editor opens one visual session at a time');
    assert.equal(await focused(canvas(second)), true, 'The newly opened editor owns focus');
    await shape(second, /^Step1$/).click();
    await second.getByRole('textbox', { name: 'Label', exact: true }).click();
    assert.equal(await focused(second.getByRole('textbox', { name: 'Label', exact: true })), true, 'Tall diagram inspector is reachable');
    await screenshots(page, 'tall-inspector-' + label);
    await align(second, -200);
    await page.waitForFunction(({ activeSelector, artworkSelector }) => {
      const active = document.querySelector(activeSelector)!;
      const box = active.querySelector(artworkSelector)!.getBoundingClientRect();
      const button = active.querySelector('.md-dg-primary')!.getBoundingClientRect();
      return box.top < 0 && box.bottom > 90 && button.top >= 0 && button.bottom <= 120;
    }, { activeSelector, artworkSelector });
    const scrolled = await geometry(second);
    await done(second).click();
    assert.deepEqual(await geometry(second), scrolled, 'Done via the pinned toolbar preserves the scrolled drawing');
    await save(page);
    assert.equal((await messages(page, 'edit')).length, 0, 'Switching instances and Done do not write');
  } finally {
    await initial.dispose();
  }
}
