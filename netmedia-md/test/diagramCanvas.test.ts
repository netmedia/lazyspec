// Visual diagram canvas: g.node → node id and link → GEdge mapping, SVG sizing from the viewBox, selection marks,
// quick-add handle placement, drop target resolution, arrow-key graph walk, key stopping rules.
import { describe, it, expect, vi } from 'vitest';
import { CanvasView, nodeAt, nodeElements, nodeIdOf, svgSize } from '../src/webview/diagram/canvas/view';
import { LAYOUT_LIMIT, translateLayout } from '../src/webview/diagram/model/layout';
import { route } from '../src/webview/diagram/canvas/routing';
import { bindEdges, edgeAt, edgeDataId, edgeKeyOf } from '../src/webview/diagram/canvas/edges';
import { handleSpots } from '../src/webview/diagram/canvas/handles';
import { dropTargetAt, sameTarget } from '../src/webview/diagram/canvas/drop';
import { canvasKey, neighbour } from '../src/webview/diagram/canvas/keys';
import type { CanvasActions } from '../src/webview/diagram/canvas/keys';
import type { Graph } from '../src/webview/diagram/model/types';

const SVG = `<svg viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
  <g class="node" id="md-mermaid-3-flowchart-ship_goods-0"><rect/><text>Ship</text></g>
  <g class="node" data-id="approve" id="whatever"><path/></g>
  <g class="node" id="md-mermaid-3-flowchart-a-b-12"><rect/></g>
  <g class="cluster" id="md-mermaid-3-lane"><rect/></g>
</svg>`;

function graph(nodes: string[], edges: [string, string][]): Graph {
  return {
    keyword: 'flowchart', dir: 'TD', headerLine: 0, indent: '    ', eol: '\n', lanes: [], raw: [],
    nodes: nodes.map((id) => ({ id, label: id, shape: 'rect', syntax: 'classic', lane: null, implicit: false, line: null })),
    edges: edges.map(([from, to], i) => ({ key: `L${i}:0`, from, to, label: '', kind: 'arrow', line: null })),
  };
}

describe('canvas mapping', () => {
  it('maps g.node to the flowchart id from data-id or the element id', () => {
    const host = document.createElement('div');
    host.innerHTML = SVG; // test fixture markup
    const map = nodeElements(host);
    expect([...map.keys()]).toEqual(['ship_goods', 'approve', 'a-b']);
    expect(nodeIdOf(host.querySelector('.cluster')!)).toBeNull();
  });

  it('finds the node under an event target, only for known ids', () => {
    const host = document.createElement('div');
    host.innerHTML = SVG;
    const text = host.querySelector('text')!;
    expect(nodeAt(text, () => true)).toBe('ship_goods');
    expect(nodeAt(text, (id) => id !== 'ship_goods')).toBeNull();
    expect(nodeAt(host.querySelector('.cluster rect'), () => true)).toBeNull();
  });

  it('marks the selected and connect-source nodes and never touches anything else', () => {
    const viewport = document.createElement('div');
    viewport.innerHTML = `<div class="md-preview-artwork">${SVG}</div>`;
    const svg = viewport.querySelector('svg');
    const view = new CanvasView(viewport);
    view.bind(() => null);
    view.mark(new Set(['approve', 'a-b']), 'ship_goods');
    expect(view.dom.querySelector('.md-dg-sel')?.getAttribute('data-id')).toBe('approve');
    expect(view.dom.querySelectorAll('.md-dg-sel').length).toBe(2);
    expect(view.dom.querySelector('.md-dg-from')?.id).toContain('ship_goods');
    view.destroy();
    expect(view.dom.querySelectorAll('.md-dg-sel, .md-dg-from').length).toBe(0);
    expect(view.dom.querySelector('svg')).toBe(svg);
  });
});

describe('arrow keys walk the graph', () => {
  const g = graph(['a', 'q', 'yes', 'no', 'end'], [['a', 'q'], ['q', 'yes'], ['q', 'no'], ['yes', 'end']]);
  it('down follows the next step, up the previous, left/right the sibling branches', () => {
    expect(neighbour(g, null, 'ArrowDown')).toBe('a');
    expect(neighbour(g, 'a', 'ArrowDown')).toBe('q');
    expect(neighbour(g, 'q', 'ArrowDown')).toBe('yes');
    expect(neighbour(g, 'yes', 'ArrowRight')).toBe('no');
    expect(neighbour(g, 'no', 'ArrowRight')).toBe('yes');
    expect(neighbour(g, 'no', 'ArrowUp')).toBe('q');
    expect(neighbour(g, 'end', 'ArrowDown')).toBe('a'); // no next step: source order, wrapping
  });
});

describe('canvas keys', () => {
  function actions(sel: string | null, link: string | null = null): CanvasActions & { calls: string[] } {
    const calls: string[] = [];
    return {
      calls, graph: () => graph(['a', 'b'], [['a', 'b']]), selected: () => sel, selectedEdge: () => link, connecting: () => false,
      select: (id) => calls.push(`select:${id}`), rename: (id) => calls.push(`rename:${id}`),
      addNext: (id, shape) => calls.push(`add:${id}${shape ? `:${shape}` : ''}`),
      startConnect: (id) => calls.push(`connect:${id}`), cancelConnect: () => calls.push('cancel'), remove: (id) => calls.push(`remove:${id}`),
      removeLink: (key) => calls.push(`unlink:${key}`),
      undo: () => calls.push('undo'), redo: () => calls.push('redo'), close: () => calls.push('close'),
    };
  }
  const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });

  it('handled keys are prevented and stopped', () => {
    const a = actions('a');
    for (const [init, call] of [
      [{ key: 'Enter' }, 'rename:a'], [{ key: 'Enter', shiftKey: true }, 'add:a:diam'], [{ key: 'a' }, 'add:a'], [{ key: 'c', code: 'KeyC' }, 'connect:a'], [{ key: 'Delete' }, 'remove:a'],
      [{ key: 'ArrowDown' }, 'select:b'], [{ key: 'z', code: 'KeyZ', metaKey: true }, 'undo'], [{ key: 'z', code: 'KeyZ', metaKey: true, shiftKey: true }, 'redo'],
      [{ key: 'Escape' }, 'select:null'],
    ] as [KeyboardEventInit, string][]) {
      const e = key(init);
      const stop = vi.spyOn(e, 'stopPropagation');
      expect(canvasKey(e, a)).toBe(true);
      expect(e.defaultPrevented).toBe(true);
      expect(stop).toHaveBeenCalled();
      expect(a.calls.at(-1)).toBe(call);
    }
  });

  it('⌘S and unrelated chords pass through to VS Code', () => {
    const a = actions('a');
    for (const init of [{ key: 's', code: 'KeyS', metaKey: true }, { key: 'p', code: 'KeyP', metaKey: true, shiftKey: true }, { key: 'x' }]) {
      const e = key(init);
      expect(canvasKey(e, a)).toBe(false);
      expect(e.defaultPrevented).toBe(false);
    }
    expect(a.calls).toEqual([]);
  });

  it('Tab keeps native focus navigation while A adds from an empty selection', () => {
    const a = actions(null);
    const tab = key({ key: 'Tab' });
    expect(canvasKey(tab, a)).toBe(false);
    expect(tab.defaultPrevented).toBe(false);
    expect(a.calls).toEqual([]);
    canvasKey(key({ key: 'a' }), a);
    expect(a.calls).toEqual(['add:null']);
  });

  it('Escape with nothing selected leaves visual mode', () => {
    const a = actions(null);
    canvasKey(key({ key: 'Escape' }), a);
    expect(a.calls).toEqual(['close']);
  });
});

describe('links: Mermaid link ids → GEdge keys, hit paths', () => {
  const g = graph(['a', 'b_c', 'c'], [['a', 'b_c'], ['b_c', 'c'], ['a', 'b_c']]);
  it('reads the link id from data-id or the element id', () => {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.id = 'md-mermaid-4-L_a_b_0';
    expect(edgeDataId(p)).toBe('L_a_b_0');
    p.setAttribute('data-id', 'L_x_y_2');
    expect(edgeDataId(p)).toBe('L_x_y_2');
  });
  it('maps by matching the ends against the graph (ids with underscores), n-th link of a pair', () => {
    expect(edgeKeyOf('L_a_b_c_0', g)).toBe('L0:0'); // a → b_c, not split at the first underscore
    expect(edgeKeyOf('L_a_b_c_1', g)).toBe('L2:0'); // the second a → b_c link
    expect(edgeKeyOf('L_b_c_c_0', g)).toBe('L1:0');
    expect(edgeKeyOf('L_q_r_0', g)).toBeNull();
    expect(edgeKeyOf('nonsense', g)).toBeNull();
  });
  it('tags paths and labels and adds one transparent hit path per link', () => {
    const host = document.createElement('div');
    host.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg"><g class="edgePaths"><path class="flowchart-link" data-id="L_a_b_0" d="M0,0L9,9"/></g>
      <g class="edgeLabels"><g class="edgeLabel"><g class="label" data-id="L_a_b_0"><text>Yes</text></g></g></g></svg>`;
    const map = bindEdges(host, (id) => (id === 'L_a_b_0' ? 'K' : null));
    expect([...map.keys()]).toEqual(['K']);
    const hit = host.querySelector('.md-dg-hit')!;
    expect(hit.getAttribute('d')).toBe('M0,0L9,9');
    expect(edgeAt(hit)).toBe('K');
    expect(edgeAt(host.querySelector('text'))).toBe('K');
    expect(edgeAt(host)).toBeNull();
  });
});

describe('SVG size', () => {
  it('reads the intrinsic size from the viewBox and leaves width and height to the viewport', () => {
    const host = document.createElement('div');
    host.innerHTML = '<svg width="100%" viewBox="4 4 600 57"></svg>';
    expect(svgSize(host.querySelector('svg')!)).toEqual({ width: 600, height: 57 });
  });
});

describe('quick-add handle placement', () => {
  const box = { left: 100, top: 50, width: 80, height: 40 };
  it('one handle on the outgoing side for each direction', () => {
    expect(handleSpots('TD', box, false)).toEqual([{ x: 140, y: 100, side: 'down', label: '' }]);
    expect(handleSpots('TB', box, false)[0].side).toBe('down');
    expect(handleSpots('LR', box, false)).toEqual([{ x: 190, y: 70, side: 'right', label: '' }]);
    expect(handleSpots('BT', box, false)).toEqual([{ x: 140, y: 40, side: 'up', label: '' }]);
    expect(handleSpots('RL', box, false)).toEqual([{ x: 90, y: 70, side: 'left', label: '' }]);
  });
  it('a decision stacks Yes and No across the flow, off the side its branches leave from', () => {
    expect(handleSpots('TD', box, true)).toEqual([{ x: 190, y: 53, side: 'right', label: 'Yes' }, { x: 190, y: 87, side: 'right', label: 'No' }]);
    const lr = handleSpots('LR', box, true);
    expect(lr.map((s) => [s.label, s.side, s.y])).toEqual([['Yes', 'down', 100], ['No', 'down', 100]]);
    expect(lr[1].x - lr[0].x).toBeGreaterThanOrEqual(70);
  });
});

describe('drop targets', () => {
  it('a step wins, then a link, else the canvas', () => {
    const host = document.createElement('div');
    host.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg"><g class="node" data-id="a"><rect/></g><path data-md-edge="L1:0"/></svg>`;
    const known = (id: string) => id === 'a';
    expect(dropTargetAt(host.querySelector('rect'), known, () => true)).toEqual({ kind: 'node', id: 'a' });
    expect(dropTargetAt(host.querySelector('path'), known, (k) => k === 'L1:0')).toEqual({ kind: 'edge', key: 'L1:0' });
    expect(dropTargetAt(host.querySelector('path'), known, () => false)).toEqual({ kind: 'canvas' });
    expect(dropTargetAt(host, known, () => true)).toEqual({ kind: 'canvas' });
    expect(sameTarget({ kind: 'node', id: 'a' }, { kind: 'node', id: 'a' })).toBe(true);
    expect(sameTarget({ kind: 'node', id: 'a' }, { kind: 'edge', key: 'a' })).toBe(false);
    expect(sameTarget(null, { kind: 'canvas' })).toBe(false);
  });
});

describe('manual connector routing', () => {
  it('returns a detour around a blocking shape and a direct route when it moves aside', () => {
    const start = { left: 0, right: 30, top: 0, bottom: 30 };
    const end = { left: 180, right: 210, top: 0, bottom: 30 };
    const obstacle = { left: 80, right: 120, top: -5, bottom: 35 };
    const points = route(start, end, [obstacle]);
    expect(points.length).toBeGreaterThan(2);
    expect(points.some((p) => p.y < obstacle.top || p.y > obstacle.bottom)).toBe(true);
    expect(route(start, end, [{ ...obstacle, top: 80, bottom: 115 }])).toEqual([{ x: 30, y: 15 }, { x: 180, y: 15 }]);
  });
});


describe('group layout translation', () => {
  it('moves only selected shapes and internal bends, clamping the whole group together', () => {
    const original = {
      nodes: new Map([['a', { x: LAYOUT_LIMIT - 6, y: 20 }], ['b', { x: LAYOUT_LIMIT - 16, y: 50 }], ['c', { x: 5, y: 60 }]]),
      bends: new Map([['internal', { x: LAYOUT_LIMIT - 4, y: 30 }], ['outside', { x: 30, y: 15 }]]),
    };
    const moved = translateLayout(original, new Set(['a', 'b']), new Set(['internal']), { x: 20, y: -3 });
    expect(moved.nodes.get('a')).toEqual({ x: LAYOUT_LIMIT - 2, y: 17 });
    expect(moved.nodes.get('b')).toEqual({ x: LAYOUT_LIMIT - 12, y: 47 });
    expect(moved.nodes.get('c')).toEqual(original.nodes.get('c'));
    expect(moved.bends.get('internal')).toEqual({ x: LAYOUT_LIMIT, y: 27 });
    expect(moved.bends.get('outside')).toEqual(original.bends.get('outside'));
    expect(original.bends.get('internal')).toEqual({ x: LAYOUT_LIMIT - 4, y: 30 });
  });
});
