// Drives the rebuilt webview in throwaway Chromium sessions.
// From extension/: npm run build, then node test/development/mermaidJourney.mts
// MD_CHROMIUM overrides the installed Google Chrome executable. MD_EVIDENCE overrides the screenshot directory.
// MD_MERMAID_CASE can select modes, designer, appearance, creation, or recovery while debugging.
import { appearanceJourney, clipboardJourney, groupJourney, placementJourney } from './mermaidJourneyAppearance.mts';
import { creationJourney, recoveryJourney, sourceStarterJourney } from './mermaidJourneyCreation.mts';
import {
  arrangeJourney, auditEditorFixesJourney, auditFixesJourney, auditWordsJourney,
  groupedDirectionJourney, responsiveFocusJourney, tallNavigation,
} from './mermaidJourneyInteractions.mts';
import { designerJourney, invalidTabHandoffJourney, modeJourney, tabHandoffJourney } from './mermaidJourneyModes.mts';
import { withPage } from './mermaidJourneySupport.mts';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const chromiumPath = process.env.MD_CHROMIUM || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

async function main() {
  const only = process.env.MD_MERMAID_CASE;
  assert.ok(!only || ['modes', 'handoff', 'designer', 'appearance', 'groups', 'direction', 'arrange', 'navigation', 'placement', 'audit-fixes', 'clipboard', 'creation', 'recovery'].includes(only), 'Unknown MD_MERMAID_CASE');
  const browser = await chromium.launch({ executablePath: chromiumPath, headless: true });
  try {
    if (!only || only === 'modes') {
      for (const width of [650, 1380]) {
        for (const theme of ['light', 'dark']) {
          await withPage(browser, { width, theme }, page => modeJourney(page, `${width}-${theme}`));
          console.log(`PASS modes, selection, geometry and focus at ${width}px in ${theme}`);
        }
      }
    }
    if (!only || only === 'handoff') {
      for (const [width, theme] of [[650, 'light'], [1380, 'dark']] as const) {
        await withPage(browser, { width, theme, diagram: true, cold: true }, tabHandoffJourney);
        await withPage(browser, { width, theme, diagram: true, cold: true }, invalidTabHandoffJourney);
        console.log(`PASS cold diagram tab, stable Source and Done handoff at ${width}px in ${theme}`);
      }
    }
    if (!only || only === 'designer') {
      for (const width of [650, 1380]) {
        for (const theme of ['light', 'dark']) {
          await withPage(browser, { width, theme, diagram: true }, page => designerJourney(page, `${width}-${theme}`));
          console.log(`PASS diagram tab toolbar, source, rename, save and close at ${width}px in ${theme}`);
        }
      }
    }
    if (!only || only === 'appearance') {
      for (const theme of ['light', 'dark']) {
        await withPage(browser, { theme }, page => appearanceJourney(page, theme));
        console.log(`PASS appearance, authored styles and live designer switching in ${theme}`);
      }
    }
    if (!only || only === 'groups') {
      for (const theme of ['light', 'dark']) {
        await withPage(browser, { theme }, page => groupJourney(page, theme));
        console.log(`PASS group title contrast, authored styles, nesting and background edits in ${theme}`);
      }
    }
    if (!only || only === 'direction') {
      await withPage(browser, { diagram: true }, groupedDirectionJourney);
      console.log('PASS grouped direction switches, saved bends and positions, undo and redo');
    }
    if (!only || only === 'arrange') {
      for (const [width, theme] of [[650, 'dark'], [1380, 'light']] as const) {
        await withPage(browser, { width, theme, diagram: true }, page => arrangeJourney(page, theme));
        console.log(`PASS selection arrangement, group drag, fit and placement in ${theme}`);
      }
    }
    if (!only || only === 'placement') {
      for (const [width, theme] of [[320, 'dark'], [850, 'light'], [1380, 'dark']] as const) {
        await withPage(browser, { width, theme }, page => placementJourney(page, `${width}-${theme}`));
        console.log(`PASS preview controls keep clear of artwork across view settings at ${width}px in ${theme}`);
      }
    }
    if (!only || only === 'audit-fixes') {
      for (const theme of ['light', 'dark']) {
        await withPage(browser, { width: 1380, theme }, auditFixesJourney);
        await withPage(browser, { width: 1380, theme }, responsiveFocusJourney);
        await withPage(browser, { width: 650, theme, diagram: true }, auditEditorFixesJourney);
        await withPage(browser, { width: 650, theme, diagram: true }, auditWordsJourney);
        console.log(`PASS narrow controls, focus, zoom readout, Properties and words recovery in ${theme}`);
      }
    }
    if (!only || only === 'navigation') {
      await withPage(browser, { theme: 'dark' }, page => tallNavigation(page, false));
      await withPage(browser, { theme: 'dark', diagram: true }, page => tallNavigation(page, true));
      console.log('PASS tall preview Edit, scroll minimap, quick-add position and inspector panning');
    }
    if (!only || only === 'clipboard') {
      await withPage(browser, { theme: 'dark' }, clipboardJourney);
      console.log('PASS full diagram PNG from preview, Zoom and editor');
    }
    if (!only || only === 'creation') {
      await withPage(browser, {}, creationJourney);
      await withPage(browser, {}, sourceStarterJourney);
      console.log('PASS blank → flowchart, rename, connect, bend, drag, save, undo/redo, reopen');
      console.log('PASS blank → sequence starter, opened in the document source, one insertion');
    }
    if (!only || only === 'recovery') {
      await withPage(browser, {}, recoveryJourney);
      console.log('PASS invalid diagram: Source opens the document, last good drawing kept, recovery never writes');
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
