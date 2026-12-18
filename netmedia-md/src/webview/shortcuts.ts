// Define platform shortcuts for keyboard routing, visible hints and accessibility.
const SHORTCUTS = {
  toggle: 'Mod+Alt+K',
  add: 'Mod+Shift+Alt+K',
  comment: 'Mod+Alt+M',
  previous: 'Mod+Alt+J',
  next: 'Mod+Alt+L',
  lightbulb: 'Mod+.',
  switchView: 'Mod+Shift+F8',
  copyClaudeReference: { mac: 'Control+Meta+K', other: 'Alt+K' },
  copyRichText: 'Mod+Alt+C',
  nextChange: 'Alt+F5',
  previousChange: 'Shift+Alt+F5',
  save: 'Mod+S',
  find: 'Mod+F',
  readingMode: 'Mod+Alt+R',
  readingPosition: 'Mod+Alt+B',
  moveBlockUp: { mac: 'Meta+Shift+Alt+ArrowUp', other: 'Shift+Alt+ArrowUp' },
  moveBlockDown: { mac: 'Meta+Shift+Alt+ArrowDown', other: 'Shift+Alt+ArrowDown' },
} as const;

type ShortcutId = keyof typeof SHORTCUTS;
export type ShortcutChord = `${'Mod' | 'Shift' | 'Alt' | 'Control' | 'Meta'}+${string}`;
const MODIFIERS = {
  Control: { flag: 'ctrlKey', glyph: '⌃', label: 'Ctrl' },
  Shift: { flag: 'shiftKey', glyph: '⇧', label: 'Shift' },
  Alt: { flag: 'altKey', glyph: '⌥', label: 'Alt' },
  Meta: { flag: 'metaKey', glyph: '⌘', label: 'Meta' },
} as const;
const MAC_ORDER = ['Control', 'Alt', 'Shift', 'Meta'] as const;
const OTHER_ORDER = ['Control', 'Shift', 'Alt', 'Meta'] as const;
const ARROWS: Readonly<Record<string, string>> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' };

export function isMac(): boolean {
  if (typeof navigator === 'undefined') return false;
  const browser = navigator as Navigator & { userAgentData?: { platform?: string } };
  return /Mac|iP(hone|[oa]d)/i.test(browser.userAgentData?.platform || browser.platform);
}

function resolveChord(shortcut: ShortcutId | ShortcutChord, mac: boolean): string {
  const chord = shortcut.includes('+') ? shortcut : SHORTCUTS[shortcut as ShortcutId];
  return typeof chord === 'string' ? chord.replace(/^Mod\+/, mac ? 'Meta+' : 'Control+') : mac ? chord.mac : chord.other;
}

export function ariaShortcut(id: ShortcutId): string {
  return resolveChord(id, isMac());
}

export function keymapShortcut(shortcut: ShortcutId | ShortcutChord): string {
  return resolveChord(shortcut, isMac()).replace(/\+[A-Z]$/, ending => ending.toLowerCase()).replaceAll('+', '-');
}

export function shortcutLabel(shortcut: ShortcutId | ShortcutChord): string {
  const mac = isMac();
  const parts = resolveChord(shortcut, mac).split('+');
  const key = parts.pop()!;
  if (mac) {
    const modifiers = MAC_ORDER.filter(name => parts.includes(name)).map(name => MODIFIERS[name].glyph);
    return modifiers.join('') + (ARROWS[key] ?? (key === 'Enter' ? '↵' : key));
  }
  const modifiers = OTHER_ORDER.filter(name => parts.includes(name)).map(name => MODIFIERS[name].label);
  return [...modifiers, ARROWS[key] ?? key].join('+');
}

/** Prefer the typed ASCII character. Option can produce a non-ASCII character or a dead key. */
export function matchesLetter(event: KeyboardEvent, letter: string): boolean {
  const { key, code } = event;
  return key.length === 1 && key.charCodeAt(0) < 128 ? key.toUpperCase() === letter : code === `Key${letter}`;
}

export function matchesShortcut(event: KeyboardEvent, id: ShortcutId): boolean {
  if (event.defaultPrevented || event.isComposing || event.getModifierState('AltGraph')) return false;
  const parts = ariaShortcut(id).split('+');
  const key = parts.pop()!;
  if (!OTHER_ORDER.every(name => event[MODIFIERS[name].flag] === parts.includes(name))) return false;
  if (/^[A-Z]$/.test(key)) return matchesLetter(event, key);
  return event.key === key || (key === '.' && event.code === 'Period');
}
