// Starters for the slash menu: Mermaid diagrams in 5 groups (flowcharts first, they open the visual editor; the plain starters are in ../starters.ts).
// Each template carries its menu `section`. Flowcharts can select a step when visual editing opens.

import { STARTERS } from '../starters';
import { NAVA_TEMPLATES } from './navaTemplates';

export interface DiagramTemplate {
  title: string;
  desc: string;
  /** Extra words the "/" filter matches on. */
  keys: string;
  text: string;
  select?: string;
  /** Heading in the "/" menu; baseSection() fills it in for the hand-made ones below. */
  section?: string;
}

const KEYS = 'diagram flowchart flow mermaid process chart';

/** The plain "Diagram" entry: a three-step starter with the first step selected. */
export const STARTER: MenuTemplate = {
  title: 'Diagram', desc: 'Flowchart you edit visually.', keys: KEYS, select: 'step', section: 'Diagrams: Process and flow',
  text: `flowchart TD
    start(["Start"]) --> step["First step"] --> done(["End"])`,
};

/** A template that sits in the "/" menu always has its section (there is no "Advanced" fallback). */
export type MenuTemplate = DiagramTemplate & { section: string };

const BASE: DiagramTemplate[] = [
  {
    title: 'Diagram: Purchase approval', desc: 'Request, approvals over budget, order and receipt.', keys: `${KEYS} purchase approval budget`,
    text: `flowchart TD
    start(["Purchase needed"]) --> req@{ shape: sl-rect, label: "Submit purchase request" }
    req --> amt{"Amount over €5,000?"}
    amt -->|No| mgr["Line manager approves"]
    amt -->|Yes| cfo[["CFO approval"]]
    cfo --> ok{"Approved?"}
    ok -->|No| reject[/"Notify requester: rejected"/]
    ok -->|Yes| po@{ shape: doc, label: "Purchase order" }
    mgr --> po
    po --> erp[("ERP")]
    po --> wait@{ shape: delay, label: "Wait for delivery" }
    wait --> recv@{ shape: trap-t, label: "Goods receipt check" }
    recv --> done(["Request closed"])
    reject --> done`,
  },
  {
    title: 'Diagram: Order to cash', desc: 'Four departments in swimlanes, one order.', keys: `${KEYS} order cash sales invoice lanes swimlane`,
    text: `flowchart LR
    subgraph cust ["Customer"]
        order(["Order placed"])
        pay[/"Payment"/]
    end
    subgraph sales ["Sales"]
        credit{"Credit OK?"}
        hold["Hold order and call customer"]
    end
    subgraph wh ["Warehouse"]
        pick@{ shape: trap-t, label: "Pick and pack" }
        ship["Ship goods"]
    end
    subgraph fin ["Finance"]
        inv@{ shape: doc, label: "Invoice" }
        paid{"Paid within 30 days?"}
        dun@{ shape: delay, label: "Dunning reminder" }
        ledger[("General ledger")]
        close(["Order closed"])
    end
    order --> credit
    credit -->|Yes| pick
    credit -->|No| hold
    hold -.-> credit
    pick --> ship --> inv
    inv --> pay --> paid
    paid -->|Yes| ledger --> close
    paid -->|No| dun -.-> pay`,
  },
  {
    title: 'Diagram: Support ticket', desc: 'From arrival to closure, with the P1 escalation path.', keys: `${KEYS} support ticket helpdesk sla`,
    text: `flowchart TD
    in[/"Ticket arrives: email, portal, phone"/] --> triage["Triage and categorise"]
    triage --> kb[("Knowledge base")]
    triage --> sev{"Severity?"}
    sev -->|P1 outage| oncall@{ shape: trap-t, label: "Page on-call engineer" }
    sev -->|P2 or P3| queue@{ shape: delay, label: "Queue by SLA" }
    oncall --> fix["Diagnose and fix"]
    queue --> fix
    fix --> conf{"Customer confirms?"}
    conf -->|No| fix
    conf -->|Yes| note@{ shape: doc, label: "Resolution note" }
    note --> closed(["Ticket closed"])`,
  },
  {
    title: 'Diagram: Employee onboarding', desc: 'HR, IT and the team lead in lanes, up to the first day.', keys: `${KEYS} onboarding employee hr lanes swimlane`,
    text: `flowchart LR
    subgraph hr ["HR"]
        signed@{ shape: doc, label: "Signed contract" }
        record[("HR system record")]
    end
    subgraph it ["IT"]
        accounts["Create accounts: email, VPN, Git"]
        laptop@{ shape: trap-t, label: "Prepare laptop" }
    end
    subgraph lead ["Team lead"]
        plan@{ shape: docs, label: "30-60-90 day plan" }
        startday@{ shape: delay, label: "Wait for start date" }
        first(["First day"])
    end
    signed --> record --> accounts
    record --> plan
    accounts --> laptop --> startday
    plan --> startday --> first`,
  },
  ...NAVA_TEMPLATES,
  {
    title: 'Diagram: Blank', desc: 'One start step to build from.', keys: `${KEYS} blank empty new`, select: 'start',
    text: `flowchart TD
    start(["Start"])`,
  },
  {
    title: 'Diagram: Class', desc: 'Classes, methods, and relationships.', keys: 'diagram mermaid class object uml inheritance interface',
    text: `classDiagram
    class Order {
        +int id
        +total()
    }
    class LineItem {
        +int quantity
        +subtotal()
    }
    Order "1" *-- "1..*" LineItem : contains`,
  },

];

const DIAGRAMS = 'Diagrams: ';
const baseSection = (t: DiagramTemplate) => t.title === 'Diagram: Class' ? DIAGRAMS + 'Structure' : DIAGRAMS + 'Process and flow';

const fromStarters: MenuTemplate[] = STARTERS.map((s) => ({
  title: 'Diagram: ' + s.label,
  desc: s.desc,
  keys: s.keys,
  text: s.source.replace(/\n+$/, ''),
  section: DIAGRAMS + s.groupLabel,
}));

const SECTION_ORDER = [
  DIAGRAMS + 'Process and flow', DIAGRAMS + 'Structure', DIAGRAMS + 'Time and plans', DIAGRAMS + 'Ideas', DIAGRAMS + 'Data',
];

/** Every template, grouped for the menu: the hand-made flowcharts first inside Process and flow, then the starters of each group. */
export const TEMPLATES: readonly MenuTemplate[] = [...BASE.map((t): MenuTemplate => ({ ...t, section: t.section ?? baseSection(t) })), ...fromStarters]
  .map((t, i) => ({ t, i, rank: SECTION_ORDER.indexOf(t.section) }))
  .sort((a, b) => (a.rank < 0 ? SECTION_ORDER.length : a.rank) - (b.rank < 0 ? SECTION_ORDER.length : b.rank) || a.i - b.i)
  .map(({ t }) => t);

/** The fenced block (without surrounding blank lines) a template inserts. */
export const fence = (t: DiagramTemplate) => `\`\`\`mermaid\n${t.text}\n\`\`\``;
