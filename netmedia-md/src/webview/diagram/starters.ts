// src/webview/diagram/starters.ts — Plain Mermaid starters for the "/" menu, in five groups (the sources are samples; dates and data are placeholders)
// Depends: nothing
// Exports: MERMAID_STARTERS (id -> source), STARTER_GROUPS, STARTERS
// Weight: low (read when the slash menu is built)

export const MERMAID_STARTERS: Record<string, string> = {
  flowchart: `flowchart TD
  accTitle: How work starts
  accDescr: From the first conversation, free and about 30 minutes, to monthly work.
  A([First conversation]) --> B{Worth building?}
  B -->|Yes| C[First step: one process]
  B -->|Not yet| D([No estimate])
  C --> E[Price agreed first]
  E --> F[Monthly work]
`,
  sequence: `sequenceDiagram
  accTitle: A month of work
  accDescr: The client sets priorities, Netmedia builds and a person checks every change.
  participant C as Client
  participant N as Netmedia
  participant S as Client system
  C->>N: Set the priorities for the month
  N->>S: Build and change
  N->>N: A person checks every change
  N-->>C: Show what was delivered
`,
  state: `stateDiagram-v2
  accTitle: Life of one change
  accDescr: An AI draft is checked by a person before it is delivered.
  [*] --> Draft
  Draft : AI draft
  Draft --> Check
  Check : Person checks
  Check --> Draft : Needs rework
  Check --> Delivered : Approved
  Delivered --> [*]
`,
  er: `erDiagram
  accTitle: Clients, systems and changes
  accDescr: A client runs systems; each system gets changes.
  CLIENT ||--o{ SYSTEM : runs
  SYSTEM ||--o{ CHANGE : gets
  SYSTEM {
    string name
    string status
  }
  CHANGE {
    string summary
    boolean checked_by_person
  }
`,
  architecture: `architecture-beta
  accTitle: A new system next to systems already in use
  accDescr: A connection layer joins systems already in use to the new web app and its data.
  group existing(cloud)[Existing]
  group built(server)[Built by Netmedia]

  service legacy(server)[Existing system] in existing
  service oldData(database)[Existing data] in existing
  service link(server)[Connection] in built
  service app(internet)[Web app] in built
  service store(database)[New data] in built

  legacy:R --> L:link
  oldData:B --> T:legacy
  link:R --> L:app
  app:B --> T:store
`,
  gantt: `gantt
  accTitle: First step and monthly work
  accDescr: Sample plan, dates are placeholders.
  title Sample plan [SAMPLE]
  dateFormat YYYY-MM-DD
  axisFormat %b %d
  section First step
  Agree scope and price :done, scope, 2027-01-04, 5d
  First working version :active, build, after scope, 15d
  Review with the client :review, after build, 3d
  section Monthly work
  Set priorities together :prio, after review, 2d
  Work on the priorities :work, after prio, 15d
  Show what was delivered :milestone, after work, 1d
`,
  timeline: `timeline
  accTitle: How work with Netmedia grows
  accDescr: First conversation, first step, monthly work.
  title How work with Netmedia grows
  First conversation : Free : About 30 minutes : No estimate
  First step : One process : A first working version : Price agreed first
  Monthly work : Priorities set together : Delivered work shown each month
`,
  mindmap: `mindmap
  root((Netmedia))
    Decide
      What is worth building
    Build or rebuild
      Old systems such as old .NET
      Upgrades
      Data migrations
    Connect
      Systems already in use
    Look after
      For years
`,
  quadrant: `quadrantChart
  accTitle: What to build first
  accDescr: Sample ranking of ideas by effort and value, placeholders only.
  title What to build first [SAMPLE]
  x-axis Low effort --> High effort
  y-axis Low value --> High value
  quadrant-1 Plan it
  quadrant-2 Build first
  quadrant-3 Maybe later
  quadrant-4 Skip for now
  Idea A: [0.2, 0.8]
  Idea B: [0.7, 0.75]
  Idea C: [0.3, 0.25]
  Idea D: [0.8, 0.2]
`,
  pie: `pie showData
  accTitle: Where a sample week goes
  accDescr: Sample data, hours per activity in one week.
  title Hours in one week [SAMPLE]
  "Writing" : 6
  "Checking" : 12
  "Tests" : 8
  "Documentation" : 4
`,
  xychart: `xychart-beta
  accTitle: Changes delivered per month
  accDescr: Sample data, bars and a line for the same four months.
  title "Changes delivered per month [SAMPLE]"
  x-axis [Jan, Feb, Mar, Apr]
  y-axis "Changes" 0 --> 14
  bar [4, 7, 9, 12]
  line [4, 7, 9, 12]
`,
};

export interface Starter { id: string; label: string; desc: string; groupLabel: string; source: string; keys: string }

const GROUPS: { id: string; label: string; items: [string, string, string][] }[] = [
  { id: 'process-and-flow', label: 'Process and flow', items: [['flowchart', 'Flowchart', 'Steps and decisions.'], ['sequence', 'Sequence', 'Who talks to whom, in order.'], ['state', 'State', 'States and the moves between them.']] },
  { id: 'structure', label: 'Structure', items: [['er', 'Entity relationship', 'Tables and how they relate.'], ['architecture', 'Architecture with icons', 'Systems and connections, with icons.']] },
  { id: 'time-and-plans', label: 'Time and plans', items: [['gantt', 'Gantt', 'A plan with tasks over time.'], ['timeline', 'Timeline', 'Events in order.']] },
  { id: 'ideas', label: 'Ideas', items: [['mindmap', 'Mind map', 'One idea and its branches.'], ['quadrant', 'Quadrant', 'Items placed on two axes.']] },
  { id: 'data', label: 'Data', items: [['pie', 'Pie', 'Shares of a whole.'], ['xychart', 'XY chart (bar and line)', 'Bars and a line on two axes.']] },
];

export const STARTER_GROUPS: readonly string[] = GROUPS.map((g) => g.label);

export const STARTERS: readonly Starter[] = GROUPS.flatMap((g) => g.items.map(([id, label, desc]) => {
  const source = MERMAID_STARTERS[id];
  if (!source) throw new Error('Missing Mermaid starter ' + id);
  return { id, label, desc, groupLabel: g.label, source, keys: 'diagram mermaid ' + g.label.toLowerCase() + ' ' + label.toLowerCase() };
}));
