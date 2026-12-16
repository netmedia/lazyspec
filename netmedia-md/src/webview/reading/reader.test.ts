// Reading preferences restore before the document projection, update live, and never serialize as edits.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Editor } from '@tiptap/core';
import { DEFAULT_SETTINGS } from '../../protocol';
import { post } from '../bridge';
import { ParagraphFocus, viewportParagraph } from '../blocks/paragraphFocus';
import { parse } from '../markdown/markdown';
import { extensions } from '../markdown/schema';
import { applyPaneLayout, applySettings } from '../settings';
import { mountReader } from './reader';
import { rememberReadingJump } from './anchors';
import { ReadingGuard } from './readingGuard';

vi.mock('../bridge', () => ({ post: vi.fn() }));

let editor: Editor | undefined;
afterEach(() => {
  const element = editor?.options.element;
  editor?.destroy();
  if (element instanceof HTMLElement) element.remove();
  document.getSelection()?.removeAllRanges();
  document.body.className = '';
  document.body.removeAttribute('data-page-width');
  document.body.removeAttribute('data-outline');
  document.body.removeAttribute('style');
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.mocked(post).mockClear();
});

describe('editing a document in Reading Mode', () => {
  const locked = { ...DEFAULT_SETTINGS, readingMode: true, paragraphFocus: false };

  function fixture(markdown = 'Text to edit.\n\n[A link](https://example.test)') {
    vi.useFakeTimers();
    const element = document.body.appendChild(document.createElement('div'));
    const ed = editor = new Editor({ element, extensions: [...extensions(), ParagraphFocus, ReadingGuard], content: parse(markdown) });
    const reader = mountReader(ed, vi.fn());
    applySettings(locked, reader);
    reader.load(undefined);
    const dom = ed.view.dom;
    const p = dom.querySelector('p')!;
    const hit = vi.spyOn(ed.view, 'posAtCoords').mockReturnValue({ pos: 5, inside: 0 });
    const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    return { ed, reader, dom, p, hit, scroll };
  }

  const click = (target: Element, init: MouseEventInit = {}) =>
    target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: 123, clientY: 210, ...init }));

  it('unlocks only this reader and leaves the caret, focus and scroll at the click', () => {
    const { ed, reader, dom, p, hit, scroll } = fixture();
    const focus = vi.spyOn(dom, 'focus');
    const before = ed.state.doc;
    click(p);
    vi.runOnlyPendingTimers();
    expect(ed.isEditable).toBe(true);
    expect(reader.isReading()).toBe(false);
    expect(ed.state.doc).toBe(before);
    expect(hit).toHaveBeenCalledWith({ left: 123, top: 210 });
    expect(ed.state.selection.from).toBe(5);
    expect(ed.state.selection.empty).toBe(true);
    expect(document.activeElement).toBe(dom);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(scroll).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();

    applySettings({ ...locked, textSize: 20 }, reader);
    expect(ed.isEditable).toBe(true);
    reader.toggleMode();
    expect(ed.isEditable).toBe(false);
    reader.toggleMode();
    expect(ed.isEditable).toBe(true);
    applySettings(locked, reader);
    applySettings(DEFAULT_SETTINGS, reader);
    expect(ed.isEditable).toBe(true);
    expect(post).toHaveBeenNthCalledWith(1, { type: 'setReadingMode', enabled: true });
    expect(post).toHaveBeenNthCalledWith(2, { type: 'setReadingMode', enabled: false });
    expect(post).toHaveBeenCalledTimes(2);
    applySettings(locked, reader);
    expect(ed.isEditable).toBe(false);
    click(p);
    vi.runOnlyPendingTimers();
    applySettings(DEFAULT_SETTINGS, reader);
    applySettings(locked, reader);
    expect(ed.isEditable).toBe(false);
  });

  it('keeps drag and double-click selections locked', () => {
    const { ed, p } = fixture();
    const selection = document.getSelection()!;
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail: 1 });
    p.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
    selection.setBaseAndExtent(p.firstChild!, 0, p.firstChild!, 4);
    click(p);
    vi.runOnlyPendingTimers();
    expect(ed.isEditable).toBe(false);
    expect(selection.toString()).toBe('Text');
    selection.collapse(p.firstChild!, 0);
    click(p);
    selection.setBaseAndExtent(p.firstChild!, 0, p.firstChild!, 4);
    click(p, { detail: 2 });
    p.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    vi.runOnlyPendingTimers();
    expect(ed.isEditable).toBe(false);
    expect(selection.toString()).toBe('Text');
    expect(post).not.toHaveBeenCalled();
  });

  it('ignores modified clicks, other buttons, links, controls, widgets and dialogs', () => {
    const { ed, p, dom, hit } = fixture();
    for (const init of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { button: 1 }, { button: 2 }]) click(p, init);
    const link = dom.querySelector('a')!;
    ed.commands.setTextSelection({ from: 1, to: 5 });
    document.getSelection()!.setBaseAndExtent(p.firstChild!, 0, p.firstChild!, 4);
    const open = vi.fn((event: Event) => {
      expect(ed.state.selection.empty).toBe(true);
      event.preventDefault();
    });
    link.addEventListener('click', open);
    click(link);
    expect(open).toHaveBeenCalledOnce();
    const button = dom.appendChild(document.createElement('button'));
    click(button);
    const details = dom.appendChild(document.createElement('details'));
    click(details.appendChild(document.createElement('summary')));
    const radio = dom.appendChild(document.createElement('input'));
    radio.type = 'radio';
    click(radio);
    expect(radio.checked).toBe(true);
    for (const parent of [dom.appendChild(document.createElement('dialog')), dom.appendChild(document.createElement('div'))]) {
      if (parent.tagName === 'DIV') parent.setAttribute('contenteditable', 'false');
      click(parent.appendChild(document.createElement('span')));
      parent.remove();
    }
    const history = dom.appendChild(document.createElement('div'));
    history.className = 'md-change-history';
    click(history);
    click(history.appendChild(document.createElement('span')));
    vi.runOnlyPendingTimers();
    expect(ed.isEditable).toBe(false);
    expect(hit).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it.each(['click', 'Space'])('unlocks and toggles a task checkbox with %s', action => {
    const { ed, reader, dom, scroll } = fixture('- [ ] First task\n- [x] Second task');
    const [first, second] = dom.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    expect([first.disabled, second.disabled]).toEqual([false, false]);
    if (action === 'click') click(first);
    else {
      first.focus();
      const space = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
      first.dispatchEvent(space);
      expect(space.defaultPrevented).toBe(false);
      expect(reader.isReading()).toBe(true);
      // jsdom does not synthesize the native keyboard activation click.
      first.click();
    }
    expect(reader.isReading()).toBe(false);
    expect(first.checked).toBe(true);
    expect(second.checked).toBe(true);
    expect(ed.state.doc.firstChild?.firstChild?.attrs.checked).toBe(true);
    expect(scroll).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('moves paragraph focus with the arrow keys while locked', () => {
    const { ed, reader, dom, scroll } = fixture('First.\n\nSecond.');
    reader.applySettings(true, true);
    const [first, second] = dom.querySelectorAll('p');
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 60, 100, 20));
    vi.spyOn(second, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 100, 20));
    const press = (key: string) => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      dom.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    vi.advanceTimersToNextFrame();
    press('ArrowDown');
    expect(viewportParagraph(ed)).toBe(second);
    press('ArrowUp');
    expect(viewportParagraph(ed)).toBe(first);
    expect(reader.isReading()).toBe(true);
    expect(scroll).not.toHaveBeenCalled();
  });
});

it('samples the latest offset once per save timer and flushes a pending checkpoint on pagehide', () => {
  vi.useFakeTimers();
  editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), ParagraphFocus], content: '<p>One</p>' });
  const reader = mountReader(editor, vi.fn());
  reader.applySettings(false, false);
  reader.load(undefined);
  const p = editor.view.dom.firstElementChild!;
  let y = 12;
  const measure = vi.spyOn(p, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, -y, 100, 100));
  for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(219);
  expect(measure).not.toHaveBeenCalled();
  y = 27;
  vi.advanceTimersByTime(1);
  expect(post).toHaveBeenLastCalledWith({ type: 'readingPosition', position: expect.objectContaining({ block: 0, offset: 27 }) });
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(220);
  expect(post).toHaveBeenCalledTimes(1);
  y = 39;
  window.dispatchEvent(new Event('scroll'));
  window.dispatchEvent(new Event('pagehide'));
  expect(post).toHaveBeenLastCalledWith({ type: 'readingPosition', position: expect.objectContaining({ offset: 39 }) });
  vi.advanceTimersByTime(220);
  expect(post).toHaveBeenCalledTimes(2);
});

it('coalesces focus updates and leaves an unchanged viewport paragraph alone', () => {
  vi.useFakeTimers();
  type Entry = Pick<IntersectionObserverEntry, 'target' | 'isIntersecting' | 'intersectionRect'>;
  let intersections: (entries: Entry[]) => void = () => {};
  const observed = new Set<Element>();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: typeof intersections) { intersections = callback; }
    observe(p: Element) { observed.add(p); }
    unobserve(p: Element) { observed.delete(p); }
    disconnect() { observed.clear(); }
  });
  editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), ParagraphFocus], content: '<blockquote><p>A</p></blockquote><p>B</p>' });
  const reader = mountReader(editor, vi.fn());
  const [a, b] = editor.view.dom.querySelectorAll('p');
  expect(observed).toEqual(new Set([a, b]));
  const rect = new DOMRect(0, 60, 100, 12);
  const entry = (p: Element, inside: boolean) => ({ target: p, isIntersecting: inside, intersectionRect: rect });
  const frame = vi.spyOn(window, 'requestAnimationFrame');
  const dispatch = vi.spyOn(editor.view, 'dispatch');
  const mutations = new MutationObserver(() => {});
  mutations.observe(editor.view.dom, { subtree: true, attributes: true });
  reader.load(undefined);
  intersections([entry(b, true), entry(a, true)]);
  for (let i = 0; i < 10; i++) window.dispatchEvent(new Event('scroll'));
  expect(frame).toHaveBeenCalledTimes(1);
  expect(mutations.takeRecords()).toHaveLength(0);
  vi.advanceTimersToNextFrame();
  expect(a.classList.contains('md-focus-paragraph')).toBe(true);
  mutations.takeRecords();
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersToNextFrame();
  expect(mutations.takeRecords()).toHaveLength(0);
  intersections([entry(a, false)]);
  vi.advanceTimersToNextFrame();
  expect(editor.view.dom.querySelector('.md-focus-paragraph')).toBe(b);
  expect(dispatch).not.toHaveBeenCalled();
  reader.applySettings(false, false);
  expect(observed.size).toBe(0);
  reader.applySettings(false, true);
  expect(observed).toEqual(new Set([a, b]));
  mutations.disconnect();
});

it('switches from caret focus to accurate viewport focus during delayed observer registration', () => {
  vi.useFakeTimers();
  type Entry = Pick<IntersectionObserverEntry, 'target' | 'isIntersecting' | 'intersectionRect'>;
  const instances: { targets: Set<Element>; deliver(entries: Entry[]): void }[] = [];
  vi.stubGlobal('IntersectionObserver', class {
    targets = new Set<Element>();
    constructor(deliver: (entries: Entry[]) => void) { instances.push({ targets: this.targets, deliver }); }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  });
  const element = document.body.appendChild(document.createElement('div'));
  editor = new Editor({ element, extensions: [...extensions(), ParagraphFocus], content: '<p>A</p><p>B</p>' });
  const reader = mountReader(editor, vi.fn());
  reader.load(undefined);
  const dom = editor.view.dom;
  const [a, b] = dom.querySelectorAll('p');
  vi.spyOn(a, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -20, 100, 15));
  const rect = new DOMRect(0, 60, 100, 15);
  vi.spyOn(b, 'getBoundingClientRect').mockReturnValue(rect);
  dom.focus();
  editor.commands.setTextSelection(2);
  expect(instances[0].targets.size).toBe(0);
  expect(dom.querySelector('.md-focus-paragraph')).toBe(a);
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersToNextFrame();
  expect(dom.querySelector('.md-focus-paragraph')).toBe(b);
  editor.commands.setTextSelection(1);
  vi.advanceTimersByTime(600);
  expect(instances).toHaveLength(1);
  expect(dom.querySelector('.md-focus-paragraph')).toBe(a);
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(300);
  expect(instances[1].targets).toEqual(new Set([a, b, dom]));
  const entry = (target: Element) => ({ target, isIntersecting: true, intersectionRect: rect });
  instances[1].deliver([entry(a)]); // Partial membership cannot supersede viewport geometry.
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersToNextFrame();
  expect(dom.querySelector('.md-focus-paragraph')).toBe(b);
  instances[1].deliver([entry(dom)]);
  vi.advanceTimersToNextFrame();
  expect(dom.querySelector('.md-focus-paragraph')).toBe(a);
  editor.commands.setTextSelection(2);
  window.dispatchEvent(new Event('scroll'));
  vi.advanceTimersByTime(220); // Registration is queued and awaiting its first post-paint slice.
  editor.destroy();
  vi.advanceTimersByTime(500);
  expect(instances[2].targets.size).toBe(0);
  element.remove();
});

describe('reading view preferences', () => {
  it('applies saved values before load and does not echo host settings or steal focus', () => {
    const onUpdate = vi.fn();
    const commit = vi.fn();
    editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), ParagraphFocus], content: '<p>Paragraph.</p>', onUpdate });
    const reader = mountReader(editor, commit);
    const focus = vi.spyOn(editor.view.dom, 'focus');
    const settings = { ...DEFAULT_SETTINGS, pageWidth: 'wide' as const, readingMode: true, paragraphFocus: false };
    const before = editor.state.doc.toJSON();
    applySettings(settings, reader);
    expect(editor.isEditable).toBe(false);
    expect(reader.paragraphFocusEnabled()).toBe(false);
    expect(document.body.dataset.pageWidth).toBe('wide');
    expect(document.body.classList.contains('md-reading')).toBe(true);
    reader.load(undefined);
    applyPaneLayout(true);
    expect(document.body.dataset.pageWidth).toBe('wide');
    applyPaneLayout(false);
    expect(document.body.dataset.pageWidth).toBe('wide');
    applySettings({ ...settings, textSize: 20 }, reader);
    expect(reader.isReading()).toBe(true);
    expect(reader.paragraphFocusEnabled()).toBe(false);
    vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
    applySettings(DEFAULT_SETTINGS, reader);
    expect(editor.isEditable).toBe(true);
    expect(reader.paragraphFocusEnabled()).toBe(true);
    expect(document.body.classList.contains('md-reading')).toBe(false);
    expect(editor.state.doc.toJSON()).toEqual(before);
    expect(onUpdate).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it('sends explicit new values for local toggles and accepts their settings echo', () => {
    editor = new Editor({ element: document.createElement('div'), extensions: [...extensions(), ParagraphFocus], content: '<p>Paragraph.</p>' });
    const reader = mountReader(editor, vi.fn());
    reader.toggleMode();
    reader.toggleParagraph();
    expect(post).toHaveBeenCalledWith({ type: 'setReadingMode', enabled: true });
    expect(post).toHaveBeenCalledWith({ type: 'setParagraphFocus', enabled: false });
    applySettings({ ...DEFAULT_SETTINGS, readingMode: true, paragraphFocus: false }, reader);
    expect(reader.isReading()).toBe(true);
    expect(reader.paragraphFocusEnabled()).toBe(false);
    expect(post).toHaveBeenCalledTimes(2);
  });
});

it.each(['MacIntel', 'Win32'])('handles reading shortcuts on %s and lets AltGr through', platform => {
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
  vi.spyOn(window, 'scrollBy').mockImplementation(() => {});
  const mac = platform === 'MacIntel';
  const mod = mac ? { metaKey: true } : { ctrlKey: true };
  const wrongMod = mac ? { ctrlKey: true } : { metaKey: true };
  editor = new Editor({ element: document.createElement('div'), extensions: extensions(), content: '<p>Text</p>' });
  const reader = mountReader(editor, vi.fn());
  reader.load(undefined);
  const press = (init: KeyboardEventInit, altGraph = false) => {
    const event = new KeyboardEvent('keydown', { altKey: true, cancelable: true, ...init });
    if (altGraph) vi.spyOn(event, 'getModifierState').mockImplementation(name => name === 'AltGraph');
    document.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(press({ ...wrongMod, key: 'r', code: 'KeyR' })).toBe(false);
  expect(press({ ...mod, key: 'x', code: 'KeyR' })).toBe(false);
  expect(press({ ...mod, key: '®', code: 'KeyR' }, true)).toBe(false);
  expect(reader.isReading()).toBe(false);
  expect(press({ ...mod, key: 'r', code: 'KeyX' })).toBe(true);
  expect(reader.isReading()).toBe(true);

  rememberReadingJump(editor.view);
  expect(reader.canGoBack()).toBe(true);
  expect(press({ ...wrongMod, key: 'b', code: 'KeyB' })).toBe(false);
  expect(press({ ...mod, key: 'x', code: 'KeyB' })).toBe(false);
  expect(press({ ...mod, key: '∫', code: 'KeyB' }, true)).toBe(false);
  expect(reader.canGoBack()).toBe(true);
  expect(press({ ...mod, key: mac ? '∫' : 'b', code: mac ? 'KeyB' : 'KeyX' })).toBe(true);
  expect(reader.canGoBack()).toBe(false);
});
