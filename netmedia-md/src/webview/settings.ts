// Reading preferences (ViewSettings from the host) → CSS custom properties and body classes, loading a non-default
// font the first time it is picked. Display only: nothing here touches the document or the saved markdown.
import { PAGE_WIDTH_PRESETS, type ViewSettings } from '../protocol';
import type { Reader } from './reading/reader';
import { post } from './bridge';
import { extraFamily, extraFontFaces } from './fonts';
import type { ExtraFont } from './fonts';
import { closeOnOutside, el, Popup, svg, type PopItem } from './menus/popup';

const loaded = new Set<ExtraFont>();
function family(key: ExtraFont): string {
  if (!loaded.has(key)) {
    loaded.add(key);
    const base = document.getElementById('editor')?.dataset.fonts;
    if (base) document.head.append(Object.assign(document.createElement('style'), { textContent: extraFontFaces(key, base) }));
  }
  return `'${extraFamily(key)}'`;
}

const EDITOR_MONO = 'var(--vscode-editor-font-family, ui-monospace, monospace)';
const LEADING = { compact: '1.5', comfortable: '', relaxed: '1.9' } as const;
const WIDTH_NAMES = { narrow: 'Narrow', normal: 'Standard', wide: 'Wide', full: 'Full' } as const;

const LINE_NAMES = { compact: 'Compact', comfortable: 'Normal', relaxed: 'Relaxed' } as const;
const FONT_NAMES = { atkinson: 'Atkinson', lexend: 'Lexend', inter: 'Inter', andika: 'Andika', system: 'System', editor: 'Editor' } as const;

export function mountViewSettings(host: HTMLElement, reader?: Reader) {
  const button = el('button', 'md-view-settings');
  button.type = 'button';
  button.title = 'View settings';
  button.setAttribute('aria-label', 'View settings');
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.append(svg('M4 7h16', 'M4 12h16', 'M4 17h16', 'M8 5v4', 'M16 10v4', 'M10 15v4'));
  host.prepend(button);
  let menu: Popup | undefined;
  let hoverOpened = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancelTimer = () => clearTimeout(timer);
  const leave = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    cancelTimer();
    timer = setTimeout(() => {
      if (menu?.el.contains(document.activeElement)) menu.close('escape');
      else menu?.close();
    }, 300);
  };
  const escape = (e: KeyboardEvent) => {
    if (e.key !== 'Escape' || !hoverOpened) return;
    e.preventDefault();
    e.stopPropagation();
    menu?.close();
  };
  const open = (hover: boolean) => {
    cancelTimer();
    const section = 'Page width';
    const popup = new Popup('md-width-menu', 'menu', section, {
      onClose: () => {
        cancelTimer();
        menu = undefined;
        hoverOpened = false;
        button.setAttribute('aria-expanded', 'false');
        document.removeEventListener('keydown', escape, true);
        window.removeEventListener('scroll', reposition);
        window.removeEventListener('resize', reposition);
      },
    });
    menu = popup;
    hoverOpened = hover;
    const reposition = () => popup.place(button.getBoundingClientRect());
    popup.el.addEventListener('pointerenter', cancelTimer);
    popup.el.addEventListener('pointerleave', leave);
    document.addEventListener('keydown', escape, true);
    window.addEventListener('scroll', reposition);
    window.addEventListener('resize', reposition);
    button.setAttribute('aria-expanded', 'true');
    const items: PopItem[] = PAGE_WIDTH_PRESETS.map((width) => {
      const selected = width === document.body.dataset.pageWidth;
      return {
        title: WIDTH_NAMES[width], section, tip: WIDTH_NAMES[width], chip: true, checked: selected, current: selected, radio: true,
        run: () => { popup.close(); button.focus({ preventScroll: true }); post({ type: 'setPageWidth', width }); },
      };
    });
    const text = 'Text size';
    const tab = (title: string, section: string, tip: string, run: () => void, selected?: boolean): PopItem =>
      ({ title, section, tip, chip: true, run, ...(selected === undefined ? {} : { checked: selected, current: selected, radio: true }) });
    items.push(
      tab('A−', text, 'Smaller text', () => post({ type: 'textSize', action: 'smaller' })),
      tab('A+', text, 'Larger text', () => post({ type: 'textSize', action: 'larger' })),
      tab('Reset', text, 'Reset text size', () => post({ type: 'textSize', action: 'reset' })),
    );
    for (const [key, section, names] of [['lineSpacing', 'Line spacing', LINE_NAMES], ['font', 'Font', FONT_NAMES]] as const) {
      for (const [value, title] of Object.entries(names)) {
        const selected = document.body.dataset[key] === value;
        items.push(tab(title, section, title, () => { popup.close(); button.focus({ preventScroll: true }); post({ type: 'setReadingPref', key, value }); }, selected));
      }
    }
    if (reader) {
      const reading = reader.isReading();
      const enabled = reader.paragraphFocusEnabled();
      items.push({
        title: 'Reading Mode', section: 'Reading', chip: true, checked: reading, current: reading,
        run: () => { popup.close(); reader.toggleMode(); },
      }, {
        title: 'Paragraph Focus', section: 'Reading', chip: true, checked: enabled, current: enabled,
        run: () => { popup.close(); reader.toggleParagraph(); },
      });
      if (reader.canGoBack()) items.push({
        title: 'Back to position', tip: 'Back to reading position', section: 'Reading', chip: true,
        run: () => { popup.close(); reader.backToPosition(); },
      });
    }
    popup.setItems(items);
    closeOnOutside(popup, button);
    reposition();
    if (!hover) popup.focus(button);
  };
  button.addEventListener('pointerenter', (e) => {
    if (e.pointerType !== 'mouse') return;
    cancelTimer();
    if (!menu) timer = setTimeout(() => open(true), 150);
  });
  button.addEventListener('pointerleave', leave);
  button.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); });
  button.addEventListener('mousedown', (e) => {
    if (menu && e.button === 0) e.preventDefault();
  });
  button.addEventListener('click', () => {
    cancelTimer();
    if (!menu) open(false);
    else if (hoverOpened) {
      hoverOpened = false;
      menu.focus(button);
    } else { menu.close(); button.focus({ preventScroll: true }); }
  });
}

export function applyPaneLayout(fitAvailableWidth: boolean) {
  document.body.classList.toggle('md-fit-pane', fitAvailableWidth);
  document.getElementById('editor')?.classList.toggle('md-fit-pane', fitAvailableWidth);
  window.dispatchEvent(new Event('md-settings'));
}

export function applySettings(s: ViewSettings, reader?: Reader) {
  const read =
    s.font === 'system' ? 'var(--sans)'
    : s.font === 'editor' ? EDITOR_MONO
    : s.font === 'atkinson' ? ''
    : `${family(s.font)}, var(--sans)`;
  const vars: Record<string, string> = {
    '--read': read,
    '--mono': s.codeFont === 'atkinsonMono' ? `${family('atkinsonMono')}, ${EDITOR_MONO}` : '',
    '--text-size': s.textSize ? `${s.textSize}px` : '',
    '--leading': LEADING[s.lineSpacing] ?? '',
    '--ui-text': s.uiSize ? `${s.uiSize}px` : '',
    '--ui-small': s.uiSize ? `${Math.max(13, s.uiSize - 2)}px` : '',
  };
  const body = document.body;
  for (const [k, v] of Object.entries(vars)) {
    if (v) body.style.setProperty(k, v);
    else body.style.removeProperty(k); // '' = the stylesheet default
  }
  body.classList.toggle('md-extra-spacing', s.extraSpacing);
  body.classList.toggle('md-theme-colors', s.colors === 'theme');
  body.classList.toggle('md-code-modus', s.codeColors === 'modus');
  body.classList.toggle('md-code-vscode', s.codeColors === 'vscode');
  body.classList.toggle('md-code-lines', s.codeLineNumbers);
  body.classList.toggle('md-code-wrap', s.codeWrap);
  body.classList.toggle('md-diagrams-text', s.diagramWidth === 'text');
  body.classList.toggle('md-diagram-next', s.diagramViewer === 'next');
  body.classList.toggle('md-diagram-blueprint', s.diagramStyle === 'blueprint');
  body.classList.toggle('md-diagram-still', s.diagramMotion === 'off');
  body.classList.toggle('md-diagram-fullscreen', s.diagramEditor === 'tab');
  body.dataset.outline = s.outline;
  body.dataset.minimap = s.minimap ? 'on' : 'off';
  body.dataset.pageWidth = s.pageWidth;
  const host = document.getElementById('editor');
  if (host) host.dataset.pageWidth = s.pageWidth;
  body.dataset.lineSpacing = s.lineSpacing;
  body.dataset.font = s.font;
  reader?.applySettings(s.readingMode, s.paragraphFocus);
  document.querySelector('.ProseMirror')?.setAttribute('spellcheck', String(s.spellcheck));
  window.dispatchEvent(new Event('md-settings')); // the outline re-checks its mode and room
}

function setRoom(element: HTMLElement | null, room: string | undefined) {
  if (!element || element.dataset.mdMinimapRoom === room) return;
  if (room) element.dataset.mdMinimapRoom = room;
  else delete element.dataset.mdMinimapRoom;
}

function setDiagramRoom(view: HTMLElement, room: string | undefined) {
  // Mermaid's SVG has descendant selectors keyed to class and style attributes.
  for (const part of view.querySelectorAll<HTMLElement>(':scope > .md-mermaid-block > :is(.md-preview-surface, .md-preview-actions)')) {
    setRoom(part, room);
  }
}

export function syncDiagramRoom(view: HTMLElement) {
  const room = document.body.dataset.mdMinimapRoom;
  if (room) setDiagramRoom(view, room);
}

export function mountMinimapRoom(minimap: HTMLElement) {
  const body = document.body;
  const top = body.querySelector<HTMLElement>('.md-top-row');
  const outline = body.querySelector<HTMLElement>(':scope > .md-outline');
  const view = body.querySelector<HTMLElement>('#editor > .md-page > .ProseMirror');
  let enabled = false;
  const apply = (enabled: boolean, hasRuler: boolean) => {
    const room = !enabled ? undefined : hasRuler ? 'ruler' : 'minimap';
    minimap.classList.toggle('md-minimap-with-ruler', hasRuler);
    if (view && body.dataset.mdMinimapRoom !== room) setDiagramRoom(view, room);
    setRoom(body, room);
    setRoom(top, room);
    setRoom(outline, room);
  };
  const update = () => apply(enabled, body.querySelector(':scope > .md-change-ruler') !== null);
  // The controller can replace the ruler in one turn. Read its final presence only.
  const changes = new MutationObserver(update);
  changes.observe(body, { childList: true });
  return {
    update: (on: boolean) => { enabled = on; update(); },
    dispose: () => { changes.disconnect(); apply(false, false); },
  };
}
