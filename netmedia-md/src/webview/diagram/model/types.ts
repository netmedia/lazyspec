// The diagram model contract: the shapes every diagram module shares (parse, patch, ops, shapes, style, canvas, panels).
// A Graph mirrors one Mermaid flowchart block. Line numbers point into that block's original text (0-based) so patch.ts
// can rewrite only the lines an edit touches; entities created by an edit have `line: null`. Pure data, no DOM.

export type Direction = 'TD' | 'TB' | 'LR' | 'RL' | 'BT';

export const EDGE_TYPES = {
  '-->': 'Arrow', '---': 'Plain line', '-.->': 'Dotted arrow', '-.-': 'Dotted line',
  '==>': 'Thick arrow', '===': 'Thick line', '<-->': 'Two arrows',
  '--o': 'Circle end', 'o--o': 'Circle at both ends', '--x': 'Cross end', 'x--x': 'Cross at both ends',
  '<-.->': 'Dotted two arrows', 'o-.-o': 'Dotted circles', 'x-.-x': 'Dotted crosses',
  '-.-o': 'Dotted circle end', '-.-x': 'Dotted cross end', '<==>': 'Thick two arrows',
  'o==o': 'Thick circles', 'x==x': 'Thick crosses', '==o': 'Thick circle end', '==x': 'Thick cross end',
} as const;

export type EdgeKind = 'arrow' | 'open' | 'dotted' | 'thick' | keyof typeof EDGE_TYPES;
export const EDGE_OPERATORS: Readonly<Record<'arrow' | 'open' | 'dotted' | 'thick', string>> = {
  arrow: '-->', open: '---', dotted: '-.->', thick: '==>',
};

export const CURVES = ['linear', 'basis', 'cardinal', 'catmullRom', 'natural', 'bumpX', 'bumpY',
  'monotoneX', 'monotoneY', 'step', 'stepBefore', 'stepAfter'] as const;
export type Curve = typeof CURVES[number];

export interface GNode {
  /** Mermaid id, e.g. `ship_goods`. Unique within the graph, never a lane id. */
  id: string;
  /** Display text, unescaped (`#quot;` → `"`). `<br/>` is kept as written. */
  label: string;
  /** Shape as written in the source: a Mermaid 12 short name or alias (`rect`, `diam`, `diamond`, `doc` …). Classic
   *  delimiters resolve to their short name (`[]` rect, `()` rounded, `([])` stadium, `[[]]` fr-rect, `[()]` cyl, `(())` circle,
   *  `((()))` dbl-circ, `{}` diam, `{{}}` hex, `[//]` lean-r, `[\\]` lean-l, `[/\]` trap-b, `[\/]` trap-t, `>]` odd). */
  shape: string;
  /** How the shape was written, so an untouched declaration keeps its syntax: classic delimiters or `@{ … }`. */
  syntax: 'classic' | 'at';
  /** Innermost lane (subgraph) id, or null at top level. */
  lane: string | null;
  /** Only referenced by id (`a --> b`), never declared with a label or shape. */
  implicit: boolean;
  /** Line holding the node's declaration (label/shape), or null for implicit and new nodes. */
  line: number | null;
}

export interface GEdge {
  /** Stable identity within one Graph lifetime: `L<line>:<n>` for parsed edges (n = position in a chain), `new:<n>` for new ones. */
  key: string;
  from: string;
  to: string;
  /** Link text, unescaped; '' when none. */
  label: string;
  kind: EdgeKind;
  id?: string;
  curve?: Curve;
  operator?: string;
  line: number | null;
}

export interface GLane {
  id: string;
  label: string;
  background?: import('./laneBackground').LaneBackground;
  /** Enclosing lane id, or null at top level. */
  parent: string | null;
  /** `direction XX` inside the subgraph, or null. */
  dir: Direction | null;
  /** `subgraph …` line and its matching `end` line, or null for new lanes. */
  line: number | null;
  endLine: number | null;
}

/** A line the model does not interpret (`classDef`, `class`, `style`, `linkStyle`, `click`, `%%` comments, `:::`, `&` chains,
 *  icon/img shapes …). Kept byte-exact by patch.ts and still rendered by Mermaid. */
export interface RawLine {
  line: number;
  text: string;
  lane: string | null;
}

export interface Graph {
  keyword: 'flowchart' | 'graph';
  dir: Direction;
  /** Line of the `flowchart TD` header (after any `---` frontmatter / `%%{init}%%` lines, which are raw). */
  headerLine: number;
  nodes: GNode[];
  edges: GEdge[];
  lanes: GLane[];
  raw: RawLine[];
  /** Indent unit seen in the block (default four spaces) and the block's line ending. */
  indent: string;
  eol: '\n' | '\r\n';
}

export type ParseResult =
  | { ok: true; graph: Graph }
  /** Not a flowchart, or a flowchart construct the visual editor must not touch (the block stays source-only). */
  | { ok: false; reason: string };

/** Result of an operation that creates something the UI should select next. */
export interface OpResult {
  graph: Graph;
  /** Node id or edge key to select after the edit, if any. */
  select?: string;
}

/** Colour scheme the renderer is drawing for. High contrast keeps Mermaid's VS Code-derived variables, unstyled. */
export type DiagramTheme = 'light' | 'dark' | 'high-contrast';

/* Module API contract (implemented by the files named; consumers import only these):
 *   model/parse.ts   parseFlowchart(text: string): ParseResult
 *   model/patch.ts   applyGraph(text: string, before: Graph, after: Graph): string   // minimal line edits; applyGraph(t, g, g) === t
 *                    printNode(n: GNode, indent: string): string, printEdge(e: GEdge): string   // used for new entities
 *   model/nodeIds.ts     makeId(label: string, taken: ReadonlySet<string>): string
 *   model/ops.ts     addStepAfter(g, fromId: string | null, shape: string, label = 'New step'): OpResult   // after a decision: edge 'Yes', then 'No'
 *                    connect(g, from, to, label?): OpResult · removeNode(g, id): Graph · removeEdge(g, key): Graph
 *                    setLabel(g, id, label): Graph · setShape(g, id, shape): Graph · setLane(g, id, lane | null): Graph
 *                    setEdgeLabel(g, key, label): Graph · setEdgeKind(g, key, kind): Graph
 *                    addLane(g, label, parent?: string | null): OpResult · renameLane(g, id, label): Graph · setDirection(g, dir): Graph
 *                    All pure: never mutate the input graph.
 *   shapes/catalog.ts  SHAPES: readonly ShapeDef[] · resolveShape(nameOrAlias): ShapeDef | undefined
 *   shapes/families.ts FAMILIES · classDefsFor(palette: 'light' | 'dark' | 'print', used?: ReadonlySet<FamilyKey>): string[]
 *   shapes/style.ts    styleForRender(text: string, theme: DiagramTheme): string   // appends classDef/class lines for unstyled nodes;
 *                                                                                    // unchanged text for high-contrast or unparseable blocks
 */
