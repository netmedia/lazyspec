// Mermaid samples used by the Chromium journey.
export const wide = [
  'flowchart LR',
  '  brief["Receive the client brief"] --> review{"Approve requirements?"}',
  '  review -->|Yes| build["Build and verify the production release"]',
  '  build --> release(["Schedule the deployment"])',
  '  classDef accent fill:#d9e9fc,stroke:#2d608e,color:#102e4a',
  '  class review accent',
].join('\n');
export const tall = 'flowchart TD\n' + Array.from({ length: 12 }, (_, i) => `  Step${i + 1} --> Step${i + 2}`).join('\n');

export function fence(source: string) {
  return '\x60\x60\x60mermaid\n' + source + '\n\x60\x60\x60';
}

// From the Nava charter reservation payment design, including its long transition labels.
const charterPayment = [
  'stateDiagram-v2',
  '  [*] --> awaiting_payment: opcija kreirana',
  '  [*] --> failed: kreiranje nije uspjelo',
  '  awaiting_payment --> payment_verification: povratak s plaćanja',
  '  awaiting_payment --> paid: webhook plaćeno',
  '  payment_verification --> paid: webhook plaćeno',
  '  payment_failed --> paid: plaćeno nakon greške',
  '  awaiting_payment --> payment_failed: webhook greška, ima pokušaja',
  '  payment_verification --> payment_failed: webhook greška, ima pokušaja',
  '  payment_failed --> awaiting_payment: novi odabir kartice',
  '  awaiting_payment --> awaiting_manual_payment: transfer, iscrpljeni pokušaji, iznos, rok, nije odabrano',
  '  payment_verification --> awaiting_manual_payment: transfer, iscrpljeni pokušaji, iznos, rok',
  '  payment_failed --> awaiting_manual_payment: transfer, iznos, nije odabrano',
  '  awaiting_manual_payment --> paid: zakašnjeli webhook plaćeno',
  '  awaiting_manual_payment --> confirmed: uvoz',
  '  awaiting_manual_payment --> expired: uvoz',
  '  expired --> confirmed: uvoz',
  '  paid --> confirmed: sinkronizacija ili uvoz',
  '  paid --> cancelled: uvoz, uz oznaku usklađivanja',
  '  awaiting_payment --> cancelled: gost',
  '  payment_failed --> cancelled: gost',
  '  awaiting_manual_payment --> cancelled: gost ili uvoz',
  '  expired --> cancelled: uvoz',
].join('\n');

export const otherKinds = [
  'sequenceDiagram\n  Alice->>Bob: Ready\n  Note over Alice,Bob: Review the request',
  'erDiagram\n  CUSTOMER ||--o{ RESERVATION_PAYMENT_VERIFICATION : requests\n  RESERVATION_PAYMENT_VERIFICATION {\n    int id PK\n    string status\n  }',
  'classDiagram\n  Payment <|-- CharterReservationPaymentVerification\n  class CharterReservationPaymentVerification {\n    +verify()\n  }',
  charterPayment,
  'gantt\n  dateFormat YYYY-MM-DD\n  section Release\n  Review :active, 2026-11-24, 2d',
  'journey\n  title Reservation\n  section Checkout\n    Select boat: 4: Guest\n    Pay: 3: Guest, Bank',
  'pie title Bookings\n  "Paid" : 8\n  "Pending" : 3',
  'mindmap\n  root((Charter))\n    Booking\n      Payment\n    Boat',
  'timeline\n  title Charter season\n  section Summer\n    June : Reservations open\n    July : First sailing',
  'gitGraph\n  commit\n  branch review\n  checkout review\n  commit\n  checkout main\n  merge review',
  'quadrantChart\n  title Bookings\n  x-axis Near --> Far\n  y-axis Low --> High\n  Charter: [0.35, 0.65]',
  `requirementDiagram
  requirement payment {
    id: 1
    text: Record the deposit
    risk: low
    verifymethod: test
  }
  element checkout {
    type: service
  }
  checkout - satisfies -> payment`,
  'block-beta\n  columns 2\n  guest["Guest"] boat["Boat"]\n  guest --> boat',
  'xychart-beta\n  title "Bookings"\n  x-axis [Jun, Jul, Aug]\n  y-axis "Count" 0 --> 10\n  bar [3, 5, 7]\n  line [2, 4, 6]',
  'C4Context\n  Person(guest, "Guest", "Books a charter")\n  System(booking, "Bookings", "Manages reservations")\n  Rel(guest, booking, "Reserves")',
  'sankey-beta\nRequests,Reserved,6\nRequests,Declined,2\nReserved,Paid,4',
];
