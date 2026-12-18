// VS Code settings: `mdEditor.openByDefault` ↔ `workbench.editorAssociations['*.md']` (removing only an association this
// extension wrote), and the reading preferences (`mdEditor.font` …) read and validated into ViewSettings for the webview.
import * as vscode from 'vscode';
import { DEFAULT_SETTINGS, DIAGRAM_STYLES, PAGE_WIDTH_PRESETS, VIEW_TYPE } from '../protocol';
import type { ViewSettings } from '../protocol';
import { READING_PREFS } from './webviewMessage';

const oneOf = <T extends string>(v: unknown, allowed: readonly T[], d: T): T => (allowed.includes(v as T) ? (v as T) : d);
/** 0 (auto) or a px value clamped to [min, max]. */
const px = (v: unknown, min: number, max: number) => (typeof v === 'number' && v > 0 ? Math.min(max, Math.max(min, Math.round(v))) : 0);

/** Windows renders bundled web fonts roughly at 100% scaling, so there the unset font is Segoe UI (System font); a chosen font always wins. */
function chosen(c: vscode.WorkspaceConfiguration, key: string) {
  const i = c.inspect(key);
  return [i?.globalValue, i?.workspaceValue, i?.workspaceFolderValue, i?.globalLanguageValue, i?.workspaceLanguageValue,
    i?.workspaceFolderLanguageValue].some(value => value !== undefined);
}

export function readViewSettings(platform = process.platform): ViewSettings {
  const c = vscode.workspace.getConfiguration('mdEditor');
  const d = { ...DEFAULT_SETTINGS, font: platform === 'win32' ? 'system' as const : DEFAULT_SETTINGS.font };
  const blameHoverDelay = c.get('blame.hoverDelay');
  return {
    font: chosen(c, 'font') ? oneOf(c.get('font'), ['atkinson', 'lexend', 'inter', 'andika', 'system', 'editor'], d.font) : d.font,
    codeFont: oneOf(c.get('codeFont'), ['editor', 'atkinsonMono'], d.codeFont),
    textSize: px(c.get('textSize'), 12, 40),
    lineSpacing: oneOf(c.get('lineSpacing'), ['compact', 'comfortable', 'relaxed'], d.lineSpacing),
    pageWidth: oneOf(c.get('pageWidth'), PAGE_WIDTH_PRESETS, d.pageWidth),
    readingMode: c.get('readingMode') === true,
    paragraphFocus: c.get('paragraphFocus') !== false,
    diagramWidth: oneOf(c.get('diagramWidth'), ['expanded', 'text'], d.diagramWidth),
    diagramViewer: oneOf(c.get('diagramViewer'), ['classic', 'next'], d.diagramViewer),
    diagramStyle: oneOf(c.get('diagramStyle'), DIAGRAM_STYLES, d.diagramStyle),
    diagramMotion: oneOf(c.get('diagramMotion'), ['authored', 'off'], d.diagramMotion),
    diagramEditor: oneOf(c.get('diagramEditor'), ['tab', 'inline'], d.diagramEditor),
    uiSize: px(c.get('uiSize'), 12, 28),
    outline: oneOf(c.get('outline'), ['auto', 'button', 'off'], d.outline),
    minimap: c.get('minimap') !== false,
    extraSpacing: c.get('extraSpacing') === true,
    spellcheck: c.get('spellcheck') !== false,
    colors: oneOf(c.get('colors'), ['github', 'theme'], d.colors),
    codeColors: oneOf(c.get('codeColors'), ['github', 'modus', 'vscode'], d.codeColors),
    codeLineNumbers: c.get('codeLineNumbers') === true,
    codeWrap: c.get('codeWrap') === true,
    blameHoverDelay: typeof blameHoverDelay === 'number' && Number.isFinite(blameHoverDelay)
      ? Math.max(1, Math.min(30, blameHoverDelay)) : d.blameHoverDelay,
  };
}

export async function setUserViewPreference(key: 'pageWidth' | 'readingMode' | 'paragraphFocus', value: unknown) {
  if (key === 'pageWidth' ? !PAGE_WIDTH_PRESETS.some(preset => preset === value) : typeof value !== 'boolean') return;
  try {
    await vscode.workspace.getConfiguration('mdEditor').update(key, value, vscode.ConfigurationTarget.Global);
  } catch {
    void vscode.window.showWarningMessage('netmedia.md could not save the view preference to User Settings.');
  }
}

/** Line spacing or font from the in-page menu; checked again here so no caller can write a value the settings enum rejects. */
export async function setReadingPref(key: 'lineSpacing' | 'font', value: string) {
  if (!(READING_PREFS[key] as readonly string[] | undefined)?.includes(value)) return;
  try {
    await vscode.workspace.getConfiguration('mdEditor').update(key, value, vscode.ConfigurationTarget.Global);
  } catch {
    void vscode.window.showWarningMessage('netmedia.md could not save the reading preference to User Settings.');
  }
}

export type GitChangesOpenIn = 'document' | 'compare' | 'source';

/** An explicitly set new preference wins; otherwise honor the old opt-out. */
export function gitChangesOpenIn(uri?: vscode.Uri): GitChangesOpenIn {
  const c = vscode.workspace.getConfiguration('mdEditor', uri);
  const setting = c.inspect<GitChangesOpenIn>('gitChangesOpenIn');
  const explicit = setting?.workspaceFolderValue ?? setting?.workspaceValue ?? setting?.globalValue;
  if (explicit !== undefined) return oneOf(explicit, ['document', 'compare', 'source'], 'document');
  return c.get<boolean>('compare.gitByDefault', true) === false ? 'source' : 'document';
}

export async function rememberGitComparison(view: Exclude<GitChangesOpenIn, 'source'>, uri: vscode.Uri): Promise<void> {
  try {
    const settings = vscode.workspace.getConfiguration('mdEditor', uri);
    const scope = settings.inspect('gitChangesOpenIn');
    const target = scope?.workspaceFolderValue !== undefined ? vscode.ConfigurationTarget.WorkspaceFolder
      : scope?.workspaceValue !== undefined ? vscode.ConfigurationTarget.Workspace : vscode.ConfigurationTarget.Global;
    await settings.update('gitChangesOpenIn', view, target);
    void vscode.window.showInformationMessage('Git changes now open ' + (view === 'document' ? 'in the document' : 'side by side') + '.');
  } catch {
    void vscode.window.showWarningMessage('netmedia.md could not save the Git changes preference to User Settings.');
  }
}

/** Only remove an association this extension wrote itself (a user may have set it via "Configure default editor"). */
const OWNED_KEY = 'mdEditor.wroteAssociation';

export async function syncOpenByDefault(state: vscode.Memento) {
  const on = vscode.workspace.getConfiguration('mdEditor').get<boolean>('openByDefault', false);
  const cfg = vscode.workspace.getConfiguration('workbench');
  const cur = cfg.inspect<Record<string, string>>('editorAssociations')?.globalValue;
  const assoc: Record<string, string> = cur && typeof cur === 'object' && !Array.isArray(cur) ? { ...cur } : {};
  if (on) {
    if (cfg.get<Record<string, string>>('editorAssociations')?.['*.md'] !== undefined) return;
    assoc['*.md'] = VIEW_TYPE;
    await cfg.update('editorAssociations', assoc, vscode.ConfigurationTarget.Global);
    await state.update(OWNED_KEY, true);
  } else {
    if (!state.get<boolean>(OWNED_KEY)) return;
    await state.update(OWNED_KEY, false);
    if (assoc['*.md'] !== VIEW_TYPE) return;
    delete assoc['*.md'];
    await cfg.update('editorAssociations', assoc, vscode.ConfigurationTarget.Global);
  }
}


// A regular netmedia.md association otherwise resolves a Git diff into two unrelated custom editors.
// Reserve the native diff as the entry point while preserving explicit choices for other diff editors.
const DIFF_OWNED_KEY = 'mdEditor.originalDiffAssociations';

export async function syncDiffAssociations(state: vscode.Memento) {
  const cfg = vscode.workspace.getConfiguration('workbench');
  const config = cfg.inspect<Record<string, string>>('diffEditorAssociations');
  if (config?.defaultValue === undefined) return; // Older VS Code versions have no separate diff association.
  const current = config.globalValue ?? {};
  const regular = cfg.get<Record<string, string>>('editorAssociations') ?? {};
  const previous = state.get<Record<string, string | null>>(DIFF_OWNED_KEY) ?? {};
  const desired = { ...current };
  const owned = { ...previous };
  for (const pattern of ['*.md', '*.markdown']) {
    const value = current[pattern];
    if (Object.hasOwn(owned, pattern) && value !== 'default') delete owned[pattern];
    if (regular[pattern] === VIEW_TYPE || value === VIEW_TYPE || owned[pattern] === VIEW_TYPE) {
      if (value === undefined || value === VIEW_TYPE) {
        owned[pattern] = value ?? null;
        desired[pattern] = 'default';
      }
    } else if (Object.hasOwn(owned, pattern)) {
      if (owned[pattern] === null) delete desired[pattern];
      else desired[pattern] = owned[pattern];
      delete owned[pattern];
    }
  }
  if (JSON.stringify(desired) === JSON.stringify(current)) return;
  await cfg.update('diffEditorAssociations', Object.keys(desired).length ? desired : undefined, vscode.ConfigurationTarget.Global);
  await state.update(DIFF_OWNED_KEY, owned);
}
