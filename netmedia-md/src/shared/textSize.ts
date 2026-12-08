// Pure helpers for the Kindle-style text size: the size the page really shows, one step up or down, clamped.
export const TEXT_SIZE_MIN = 12;
export const TEXT_SIZE_MAX = 40;
export const TEXT_SIZE_STEP = 2;
const AUTO_FLOOR = 17;

/** Body px the page shows: the setting, or (when 0) `editor.fontSize` × 1.2 never below 17 (same formula as tokens.css). */
export const effectiveTextSize = (configured: number, editorFontSize: number): number =>
  configured > 0 ? Math.round(configured) : Math.max(AUTO_FLOOR, Math.round(editorFontSize * 1.2));

/** One step from `current` (`dir` +1 larger, -1 smaller), clamped to [TEXT_SIZE_MIN, TEXT_SIZE_MAX]. */
export const stepTextSize = (current: number, dir: 1 | -1): number =>
  Math.min(TEXT_SIZE_MAX, Math.max(TEXT_SIZE_MIN, Math.round(current) + dir * TEXT_SIZE_STEP));

/** Where Reset writes 0: the highest-precedence target that has a value (workspace over user), or none when nothing is set. */
export const resetTarget = (v: { workspaceValue?: unknown; globalValue?: unknown } | undefined): 'workspace' | 'global' | undefined =>
  v?.workspaceValue !== undefined ? 'workspace' : v?.globalValue !== undefined ? 'global' : undefined;
