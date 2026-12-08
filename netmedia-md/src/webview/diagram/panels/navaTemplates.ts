// Complete Nava booking-flow examples from the two OpenSpec Figma overview exports (18:350 and 75:346).
import { writeLayout, type Point } from '../model/layout';
import type { Curve } from '../model/types';
import type { DiagramTemplate } from './templates';

type Kind = 'screen' | 'decision' | 'mmk' | 'nava' | 'prepared' | 'asyncEvent';
type Node = readonly [label: string, kind: Kind];
type Position = readonly [id: string, x: number, y: number];

const shared: Record<string, Node> = {
  reserve: ['Click RESERVE on<br/>Boat page', 'screen'],
  cart: ['Cart Page', 'screen'],
  offers: ['Call MMK Offers API', 'mmk'],
  available: ['Boat<br/>Available?', 'decision'],
  manual_offer: ['Send enquiry mail to Nava<br/>to send manual offer', 'nava'],
  client_enquiry: ['Send enquiry mail<br/>to client', 'nava'],
  enquiry_sent: ['Show enquiry sent<br/>message and page to user', 'screen'],
  order: ['Order details +<br/>Personal data forms', 'screen'],
  mmk_users: ['Call MMK Users API<br/>create or update', 'mmk'],
  mmk_reservation: ['Call MMK Reservation API<br/>create + raise option', 'mmk'],
  save_reservation: ['Create new reservation<br/>and client data in our db', 'nava'],
  reservation_ok: ['Reservation<br/>OK?', 'decision'],
  update_status: ['Update status', 'nava'],
  prepare_payment: ['Prepare payment<br/>information and data for user', 'prepared'],
  card_entry: ['Card Entry &<br/>Payment', 'screen'],
  payment_ok: ['Payment<br/>OK?', 'decision'],
  retry_screen: ['Display Option Duration +<br/>give option to retry payment', 'screen'],
  thanks: ['Thank you', 'screen'],
  webhook: ['Web hook call to our API<br/>by payment gateway', 'asyncEvent'],
  confirm_mmk: ['Confirm Reservation +<br/>Record Payment in MMK API', 'mmk'],
};

const styles = `    classDef screen fill:#fff,stroke:#252525,stroke-width:2px,color:#222
    classDef decision fill:#ffedbf,stroke:#252525,stroke-width:2px,color:#222
    classDef mmk fill:#d9ccfa,stroke:#252525,stroke-width:2px,color:#222
    classDef nava fill:#bfe4fb,stroke:#252525,stroke-width:2px,color:#222
    classDef prepared fill:#bfe4fb,stroke:#329ff4,stroke-width:2px,color:#222
    classDef asyncEvent fill:#ccf1d4,stroke:#252525,stroke-width:2px,color:#222`;

const throughReservation = `    reserve --> cart
    cart -->|ON LOAD| offers
    offers -->|"Availability data<br/>+ payment terms"| available
    offers -->|MMK API not available| manual_offer --> client_enquiry --> enquiry_sent
    available -->|"Yes · REDIRECT"| order
    order -->|SUBMIT| mmk_users
    mmk_users -->|Receive Id of user| mmk_reservation
    mmk_reservation -->|Receive confirmation data + payment terms| save_reservation --> reservation_ok
    reservation_ok -->|Yes| prepare_payment
    reservation_ok reservation_failed@-->|"No · boat not available<br/>user data not valid · system error"| update_status`;

const cardPayment = `    card_entry -->|SUBMIT| payment_ok
    payment_ok -->|No| retry_screen
    retry_screen retry@-.->|"Retry payment<br/>up to x times · configurable"| card_entry
    payment_ok thank_you@-->|Yes| thanks
    payment_ok gateway@-.->|"Yes · async, handled by payment gateway"| webhook
    webhook --> confirm_mmk --> record_payment --> receipt`;

function bookingFlow(
  variants: Record<string, Node>, positions: readonly Position[], connections: string, bends: readonly Position[],
  curves: Record<string, Curve>,
): string {
  const groups = new Map<Kind, string[]>();
  const declarations = positions.map(([id]) => {
    const [label, kind] = variants[id] ?? shared[id];
    const members = groups.get(kind) ?? [];
    members.push(id);
    groups.set(kind, members);
    return kind === 'decision' ? `    ${id}{"${label}"}` : `    ${id}("${label}")`;
  });
  const classes = [...groups].map(([kind, ids]) => `    class ${ids.join(',')} ${kind}`);
  const points = (items: readonly Position[]) => new Map<string, Point>(
    items.map(([id, x, y]) => [id, { x: x * 1.22, y: y * 0.92 }]),
  );
  const connectorStyles = Object.entries(curves).map(([id, curve]) => `    ${id}@{ curve: ${curve} }`);
  const text = ['flowchart TD', ...declarations, throughReservation, connections, cardPayment, ...connectorStyles, styles, ...classes].join('\n');
  return writeLayout(text, { nodes: points(positions), bends: points(bends) }, 0, '\n');
}

const cardOnly = bookingFlow({
  alternatives: ['Return alternative boats list<br/>+ explanation/status', 'nava'],
  explain_alternatives: ['User sees explanation and<br/>alternatives, if available', 'screen'],
  choose_alternative: ['User selects and<br/>re-enters the process', 'screen'],
  record_payment: ['Confirm reservation and<br/>record payment in Nava system', 'nava'],
  receipt: ['Send Payment received<br/>email to User', 'nava'],
}, [
  ['reserve', 80, 50], ['cart', 80, 188], ['offers', 80, 345], ['available', 383, 345],
  ['manual_offer', 80, 507], ['client_enquiry', 80, 649], ['enquiry_sent', 80, 786],
  ['order', 643, 345], ['mmk_users', 643, 505], ['mmk_reservation', 643, 665],
  ['save_reservation', 643, 825], ['reservation_ok', 643, 968], ['update_status', 880, 825],
  ['alternatives', 880, 508], ['explain_alternatives', 1134, 509], ['choose_alternative', 1134, 345],
  ['prepare_payment', 318, 968], ['card_entry', 318, 1137], ['payment_ok', 318, 1316],
  ['retry_screen', 318, 1598], ['thanks', 556, 1598], ['webhook', 777, 1137],
  ['confirm_mmk', 1070, 1137], ['record_payment', 1070, 1294], ['receipt', 1070, 1444],
], `    available unavailable@-->|No| alternatives
    update_status -->|Keep data for analysis or future sales| alternatives
    alternatives -->|RETURN| explain_alternatives --> choose_alternative
    choose_alternative return_to_cart@-.-> cart
    prepare_payment -->|REDIRECT| card_entry`, [
  ['unavailable', 880, 233], ['return_to_cart', 1134, 188], ['retry', 120, 1598],
  ['gateway', 534, 1316], ['thank_you', 556, 1342], ['reservation_failed', 880, 968],
], {
  unavailable: 'stepBefore', return_to_cart: 'stepAfter', retry: 'stepBefore', gateway: 'stepBefore',
  thank_you: 'stepAfter', reservation_failed: 'stepAfter',
});

const cardAndBank = bookingFlow({
  follow_up: ['Send email to Nava to follow<br/>up and manually resolve', 'nava'],
  contact_message: ['Explain the issue and tell<br/>the user Nava will contact them', 'screen'],
  payment_method: ['Credit card or<br/>Bank transfer?', 'decision'],
  bank: ['Show Bank transfer<br/>information', 'screen'],
  unresolved: ['Retry did not succeed or<br/>Bank transfer was chosen', 'mmk'],
  payment_info: ['Send Payment<br/>information email to User', 'nava'],
  pending_notice: ['Send payment not done mail<br/>to Nava to check account or<br/>contact user', 'nava'],
  manual_mmk: ['Manually confirm or cancel<br/>in MMK after email or<br/>receipt of bank transfer', 'asyncEvent'],
  import_mmk: ['Import reservation updates<br/>from MMK every 2h', 'mmk'],
  record_payment: ['Confirm or cancel reservation<br/>and record payment in<br/>Nava system', 'nava'],
  receipt: ['Send email to User', 'nava'],
}, [
  ['reserve', 94, 46], ['cart', 94, 175], ['offers', 94, 320], ['available', 377, 320],
  ['manual_offer', 94, 471], ['client_enquiry', 94, 605], ['enquiry_sent', 94, 732],
  ['order', 682, 320], ['mmk_users', 682, 450], ['mmk_reservation', 682, 598],
  ['save_reservation', 682, 747], ['reservation_ok', 682, 878], ['update_status', 862, 747],
  ['follow_up', 862, 453], ['contact_message', 1074, 453],
  ['prepare_payment', 502, 878], ['payment_method', 323, 878], ['bank', 75, 1044],
  ['card_entry', 323, 1044], ['payment_ok', 323, 1213], ['retry_screen', 323, 1373],
  ['unresolved', 323, 1521], ['payment_info', 492, 1521], ['pending_notice', 662, 1521], ['thanks', 832, 1521],
  ['webhook', 742, 1036], ['confirm_mmk', 1074, 878], ['record_payment', 1074, 1157], ['receipt', 870, 1157],
  ['import_mmk', 1074, 1341], ['manual_mmk', 1074, 1520],
], `    available unavailable@-->|No| follow_up
    update_status -->|Keep data for analysis or future sales| follow_up
    follow_up -->|RETURN| contact_message
    prepare_payment --> payment_method
    payment_method -->|"Credit card · REDIRECT"| card_entry
    payment_method bank_selection@-->|"Bank transfer · REDIRECT"| bank
    retry_screen bank_fallback@-->|Pay by bank transfer| bank
    retry_screen -->|No success| unresolved
    bank bank_details@--> unresolved
    unresolved --> payment_info --> pending_notice --> thanks
    unresolved manual_followup@-.->|"Async · handled in MMK"| manual_mmk
    manual_mmk --> import_mmk --> record_payment`, [
  ['unavailable', 862, 197], ['bank_selection', 75, 878], ['bank_fallback', 175, 1373],
  ['bank_details', 75, 1521], ['retry', 218, 1310], ['gateway', 521, 1213],
  ['thank_you', 832, 1240], ['manual_followup', 1074, 1625], ['reservation_failed', 862, 878],
], {
  unavailable: 'stepBefore', bank_selection: 'stepAfter', bank_fallback: 'stepBefore', bank_details: 'stepBefore',
  retry: 'stepBefore', gateway: 'stepBefore', thank_you: 'stepAfter', manual_followup: 'stepBefore',
  reservation_failed: 'stepAfter',
});

export const NAVA_TEMPLATES: readonly DiagramTemplate[] = [
  {
    title: 'Diagram: Nava booking · card only',
    desc: 'Complete Figma example with alternative boats, card retry and payment confirmation.',
    keys: 'diagram flowchart flow mermaid process chart nava charter booking card mmk example',
    text: cardOnly,
  },
  {
    title: 'Diagram: Nava booking · card and bank transfer',
    desc: 'Complete Figma example with card and bank transfer, manual follow-up and MMK import.',
    keys: 'diagram flowchart flow mermaid process chart nava charter booking card bank transfer mmk example',
    text: cardAndBank,
  },
];
