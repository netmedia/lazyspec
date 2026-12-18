// The "smart" layer of the diagram editor (plan: extension/plans/mermaid-super-edit.md, Phase 3): ⌘K command bar
// (smart/command.ts), the checks card (smart/checks.ts), Open in tab (host/diagramTab.ts, F), Trace (T), Tools (⌘. hides
// the editing tools for a quiet canvas), Tidy (⇧⌘L, the automatic layout) and Start with words (smart/words.ts) for an
// empty diagram. In a diagram tab it lays the editor out full size (superEdit.ts).
// It wraps a DiagramEditor from outside, through its public API (edit, select, value, focus), so editor.ts stays as is.
// Every key it handles stops in the editor (sync.ts rule); ⌘S always passes through to the document save.
import { shortcutLabel } from '../../shortcuts';
import type { DiagramEditor } from '../editor';
import { parseFlowchartCached } from '../model/parse';
import { inDiagramTab, setSuper } from '../superEdit';
import { nodeElements } from '../canvas/view';
import { wireLineDrop } from '../canvas/lineDrop';
import { shapeSidebar } from '../panels/sidebar';
import { installRibbon } from '../panels/ribbon';
import { nudge } from '../panels/shapePicker';
import { connect, setEdgeKind } from '../model/ops';
import type { EdgeKind } from '../model/types';
import { STARTER } from '../panels/templates';
import { findIssues, type Issue } from './checks';
import { findStep, suggest, type Suggestion } from './command';
import { tracePaths, wordsToFlowchart } from './words';

const btn = (text: string, label: string, run: () => void, cls = 'md-dg-btn') => {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: cls, textContent: text, title: label });
  b.setAttribute('aria-label', label);
  b.addEventListener('click', run);
  return b;
};
const passSave = (e: KeyboardEvent) => (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's';

export interface SmartOptions {
  /** Replace the whole block text as one user edit (Start with words). */
  replaceText(text: string): void;
}

export function installSmart(editor: DiagramEditor, opts: SmartOptions) {
  const dom = editor.dom;
  const graph = () => { const r = parseFlowchartCached(editor.value); return r.ok ? r.graph : null; };
  const canvas = () => dom.closest('.md-preview-surface')?.querySelector<HTMLElement>('.md-dg-canvas') ?? null;
  const header = dom.querySelector('.md-dg-bar');

  // ── Trace: dim everything that is not on a path through the selected step ──
  let tracing = false;
  let frame = 0;
  const paintTrace = () => {
    const c = canvas();
    if (!c) return;
    const id = editor.selected, g = graph();
    c.classList.toggle('md-dg-tracing', tracing && !!id);
    c.querySelectorAll('.md-trace').forEach((n) => n.classList.remove('md-trace'));
    if (!tracing || !g || !id) return;
    const t = tracePaths(g, id);
    for (const [nid, el] of nodeElements(c)) if (t.nodes.has(nid)) el.classList.add('md-trace');
    for (const el of c.querySelectorAll('[data-md-edge]')) if (t.edges.has(el.getAttribute('data-md-edge') ?? '')) el.classList.add('md-trace');
  };
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(paintTrace); };
  const watch = new MutationObserver(() => { if (tracing) later(); });
  const setTrace = (on: boolean) => {
    tracing = on;
    trace.setAttribute('aria-pressed', String(on));
    const c = canvas();
    watch.disconnect();
    if (c && on) watch.observe(c, { childList: true, subtree: true });
    paintTrace();
  };
  const trace = btn('Trace', 'Trace the paths through the selected step (T)', () => { setTrace(!tracing); editor.focus(); }, 'md-dg-btn md-dg-trace-btn');
  trace.setAttribute('aria-pressed', 'false');

  // ── Tools: hide the editing tools for a quiet canvas ──
  const tools = btn('Tools', `Show or hide the editing tools (${shortcutLabel('Mod+.')})`, () => {
    tools.setAttribute('aria-pressed', String(!dom.classList.toggle('md-dg-quiet')));
  }, 'md-dg-btn md-dg-tools-toggle');
  tools.setAttribute('aria-pressed', 'true');

  // ── Tidy: back to Mermaid's automatic layout (the editor's own Auto layout action) ──
  const tidy = () => {
    const b = header?.querySelector<HTMLButtonElement>('button[aria-label="Restore automatic layout and routes"]');
    if (b && !b.hidden) b.click();
  };

  // ── Start with words: an empty diagram is a text box ──
  const words = document.createElement('section');
  words.className = 'md-dg-words';
  words.hidden = true;
  words.setAttribute('aria-label', 'Start with words');
  const area = document.createElement('textarea');
  area.setAttribute('aria-label', 'Steps, one per line');
  area.placeholder = 'Order received\nCheck stock\nIn stock?\n  yes: Pick & pack\n  no: Backorder → Check stock\nShip goods';
  area.rows = 9;
  let wordsSource = '';
  const offersWords = () => editor.value.trim() === STARTER.text.trim() || (graph()?.nodes.length ?? Infinity) <= 1;
  const closeWords = (refocus = true) => { words.hidden = true; pill.hidden = !offersWords(); if (refocus) editor.focus(); };
  const draw = () => {
    if (wordsSource !== editor.value) { closeWords(); return; }
    const text = wordsToFlowchart(area.value, graph()?.dir === 'LR' ? 'LR' : 'TD');
    if (!text) { area.focus(); return; }
    words.hidden = true;
    pill.hidden = true;
    opts.replaceText(text);
    editor.focus();
  };
  area.addEventListener('keydown', (e) => {
    if (passSave(e)) return;
    e.stopPropagation();
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); draw(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeWords(); }
  });
  const drawKey = shortcutLabel('Mod+Enter');
  words.append(
    Object.assign(document.createElement('strong'), { textContent: 'Start with words' }),
    Object.assign(document.createElement('p'), { textContent: `One step per line. A line ending in “?” is a decision; indent its answers (yes: …, no: … → back to a step). ${drawKey} draws it.` }),
    area,
    (() => { const row = document.createElement('div'); row.append(btn('Draw', `Draw these steps (${drawKey})`, draw, 'md-dg-btn md-dg-primary'), btn('Close', 'Close', () => closeWords())); return row; })(),
  );
  // an empty diagram only gets a small pill in the corner; the card opens on request, so the canvas stays usable
  const pill = btn('Start with words', 'Write the steps as text, one per line', () => openWords(), 'md-dg-btn md-dg-words-pill');
  pill.hidden = true;
  dom.append(words, pill);
  const openWords = () => { wordsSource = editor.value; pill.hidden = true; words.hidden = false; area.focus(); };

  // ── ⌘K command bar ──
  let bar: HTMLElement | null = null;
  const closeBar = (refocus = true) => { bar?.remove(); bar = null; if (refocus) editor.focus(); };
  const openBar = () => {
    if (bar) { bar.querySelector('input')?.focus(); return; }
    bar = document.createElement('div');
    bar.className = 'md-dg-cmd';
    bar.setAttribute('role', 'dialog');
    bar.setAttribute('aria-label', 'Ask the diagram');
    const input = Object.assign(document.createElement('input'), { type: 'text', className: 'md-dg-cmd-input', placeholder: 'quality check before ship · connect paid to close · rename … to …' });
    input.setAttribute('aria-label', 'Command');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    const list = document.createElement('ul');
    list.className = 'md-dg-cmd-list';
    list.setAttribute('role', 'listbox');
    list.id = `md-dg-cmd-${Math.random().toString(36).slice(2)}`;
    input.setAttribute('aria-controls', list.id);
    let items: Suggestion[] = [];
    let at = 0;
    const paint = () => {
      list.replaceChildren(...items.map((s, i) => {
        const li = Object.assign(document.createElement('li'), { className: 'md-dg-cmd-item', textContent: s.title, id: `${list.id}-${i}` });
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', String(i === at));
        li.addEventListener('mousedown', (e) => { e.preventDefault(); at = i; apply(); });
        return li;
      }));
      if (items.length) input.setAttribute('aria-activedescendant', `${list.id}-${at}`);
      else input.removeAttribute('aria-activedescendant');
    };
    const refresh = () => {
      const g = graph();
      const q = input.value.trim();
      const extra: Suggestion[] = [];
      if (/^(tidy|auto ?layout|clean ?up|arrange)/i.test(q)) extra.push({ title: 'Tidy: automatic layout and routes', run: (x) => x, action: tidy });
      if (/^(words|write|start|text)/i.test(q)) extra.push({ title: 'Start with words…', run: (x) => x, action: () => openWords() });
      const tm = /^trace\s*(.*)$/i.exec(q);
      if (tm) {
        const n = g && tm[1] ? findStep(g, tm[1]) : undefined;
        extra.push({ title: n ? `Trace ${n.label}` : 'Trace the selected step', run: (x) => x, action: () => { if (n) editor.select(n.id); setTrace(true); } });
      }
      items = [...extra, ...(g && !extra.length ? suggest(g, input.value, editor.selected) : [])];
      at = 0;
      paint();
    };
    const apply = () => {
      const s = items[at];
      if (!s) return;
      closeBar(false);
      if (s.action) { editor.focus(); s.action(); return; }
      if (s.find) editor.select(s.find);
      else editor.edit(s.run);
      editor.focus();
    };
    input.addEventListener('input', refresh);
    input.addEventListener('keydown', (e) => {
      if (passSave(e)) return;
      e.stopPropagation();
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (items.length) { at = (at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; paint(); } }
      else if (e.key === 'Enter') { e.preventDefault(); apply(); }
      else if (e.key === 'Escape') { e.preventDefault(); closeBar(); }
    });
    input.addEventListener('blur', () => setTimeout(() => { if (bar && !bar.contains(document.activeElement)) closeBar(false); }, 0));
    const hint = Object.assign(document.createElement('div'), { className: 'md-dg-cmd-hint', textContent: 'Uses your step names: before / after / between, connect … to …, rename … to …, delete …. A “?” makes a decision.' });
    bar.append(input, list, hint);
    dom.append(bar);
    input.focus();
  };

  // ── checks card ──
  const dismissed = new Set<string>();
  const card = document.createElement('aside');
  card.className = 'md-dg-check';
  card.setAttribute('aria-live', 'polite');
  card.hidden = true;
  dom.append(card);
  let current: Issue | undefined;
  const changed = () => {
    pill.hidden = !words.hidden || !offersWords();
    const g = graph();
    current = g ? findIssues(g).find((i) => !dismissed.has(i.key)) : undefined;
    card.hidden = !current;
    if (!current) { card.replaceChildren(); return; }
    const issue = current;
    const title = Object.assign(document.createElement('strong'), { textContent: issue.title });
    const detail = Object.assign(document.createElement('p'), { textContent: issue.detail });
    const actions = document.createElement('div');
    actions.append(
      btn('Show', `Select ${issue.title.toLowerCase()}`, () => { editor.select(issue.ids[0]); editor.focus(); }),
      btn('Ignore', 'Ignore this check', () => { dismissed.add(issue.key); changed(); editor.focus(); }),
    );
    card.replaceChildren(title, detail, actions);
  };

  // ── header buttons and keys ──
  // In the page: move this diagram to its own editor tab. In a tab it already is the whole view.
  const full = btn('Open in tab', 'Edit this diagram in its own tab (F)', () => {
    dom.closest('.md-preview-block')?.dispatchEvent(new Event('md-diagram-tab'));
  }, 'md-dg-btn md-dg-full');
  full.hidden = inDiagramTab();
  const askKey = shortcutLabel('Mod+K');
  const ask = btn(`Ask ${askKey}`, `Add, connect, rename or find by typing (${askKey})`, () => openBar(), 'md-dg-btn md-dg-ask');
  const actions = header?.querySelector('.md-dg-actions');
  const source = actions?.querySelector('button[aria-label="Edit the diagram source"]');
  header?.querySelector('.md-dg-group-view')?.append(trace, tools);
  actions?.insertBefore(ask, source ?? null);
  actions?.insertBefore(full, source ?? null);

  // ── Lines: a connector style dropped on a connector (or Enter on a style with a connector selected) restyles it ──
  const restyle = (key: string, op: string) => { editor.edit((g) => setEdgeKind(g, key, op as EdgeKind)); editor.selectEdge(key); editor.focus(); };
  dom.addEventListener('md-dg-line', (e) => {
    const { op, button } = (e as CustomEvent<{ op: string; button: HTMLElement }>).detail;
    const key = editor.selectedEdge;
    if (key) restyle(key, op);
    else nudge(button, 'Select a connector, or drag onto one');
  });

  // The canvas is the preview viewport, a sibling of `dom`, so listen on the surface that holds both; the listener drops
  // itself once this editor is gone (the surface outlives it).
  const keys = new AbortController();
  let openGallery: (() => void) | null = null;
  const onKey = (e: KeyboardEvent) => {
    if (!dom.isConnected) { keys.abort(); return; }
    if (e.defaultPrevented || e.isComposing || e.altKey) return;
    const onCanvas = e.target instanceof HTMLElement && e.target.classList.contains('md-dg-canvas');
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); e.stopPropagation(); openBar(); }
    else if (onCanvas && openGallery && e.key === '/' && !e.metaKey && !e.ctrlKey) { e.preventDefault(); e.stopPropagation(); openGallery(); }
    else if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === '.') { e.preventDefault(); e.stopPropagation(); tools.click(); }
    else if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); e.stopPropagation(); tidy(); }
    else if (onCanvas && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 't') { e.preventDefault(); e.stopPropagation(); trace.click(); }
    else if (onCanvas && !full.hidden && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); e.stopPropagation(); full.click(); }
    else if (tracing && onCanvas) later(); // arrows / Enter move the selection: follow it
  };

  queueMicrotask(() => {
    (dom.closest<HTMLElement>('.md-preview-surface') ?? dom).addEventListener('keydown', onKey, { capture: true, signal: keys.signal });
    if (inDiagramTab() && dom.isConnected) {
      setSuper(dom, true);
      // full size: shapes live in a left column (the top bar keeps Lines, Layout, View and the actions)
      const gallery = shapeSidebar((key) => { editor.addShape(key); editor.focus(); }, () => editor.focus(), keys.signal);
      dom.append(gallery.dom);
      openGallery = gallery.openSearch;
      // the ribbon's property panels follow the selection (the inspector re-renders on every selection or edit)
      if (header) {
        const ribbon = installRibbon(header as HTMLElement, { graph, step: () => editor.selected, link: () => editor.selectedEdge, edit: (op) => editor.edit(op) });
        const inspector = dom.querySelector('.md-dg-inspector');
        let tick = 0; // the inspector re-renders in many small mutations: refresh the ribbon once per frame
        const follow = new MutationObserver(() => { if (!tick) tick = requestAnimationFrame(() => { tick = 0; ribbon.refresh(); }); });
        if (inspector) follow.observe(inspector, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
        keys.signal.addEventListener('abort', () => follow.disconnect());
      }
    }
    // Full size: the canvas starts below the measured toolbar.
    const surface = dom.closest<HTMLElement>('.md-preview-surface');
    if (header && surface && typeof ResizeObserver !== 'undefined') {
      const fit = new ResizeObserver(() => {
        if (!dom.isConnected) { fit.disconnect(); return; }
        surface.style.setProperty('--dg-bar-h', `${Math.ceil((header as HTMLElement).getBoundingClientRect().height)}px`);
      });
      fit.observe(header);
      keys.signal.addEventListener('abort', () => fit.disconnect());
    }
    canvas()?.addEventListener('click', () => { if (tracing) later(); }, { signal: keys.signal });
    const c = canvas();
    if (c) wireLineDrop(c, {
      known: (key) => !!graph()?.edges.some((edge) => edge.key === key),
      apply: restyle,
      // magnetic drop between two neighbouring steps: link them in that style, or restyle the link they already have
      connect: (from, to, op) => {
        const existing = graph()?.edges.find((edge) => (edge.from === from && edge.to === to) || (edge.from === to && edge.to === from));
        if (existing) { restyle(existing.key, op); return; }
        editor.edit((g) => {
          const r = connect(g, from, to);
          return r.select ? { graph: setEdgeKind(r.graph, r.select, op as EdgeKind), select: r.select } : r;
        });
        editor.focus();
      },
    }, keys.signal);
    dom.addEventListener('md-dg-source-changed', () => {
      if (!words.hidden && wordsSource !== editor.value) closeWords(words.contains(document.activeElement));
      if (bar) closeBar(bar.contains(document.activeElement));
      changed();
    }, { signal: keys.signal });
    changed();
  });
}
