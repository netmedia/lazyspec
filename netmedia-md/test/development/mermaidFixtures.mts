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

export const otherKinds = [
  ['sequenceDiagram', '  Alice->>Bob: Ready'],
  ['erDiagram', '  CUSTOMER ||--o{ ORDER : places'],
  ['classDiagram', '  Animal <|-- Duck'],
  ['stateDiagram-v2', '  [*] --> Ready'],
  ['gantt', '  dateFormat YYYY-MM-DD', '  Review :2026-11-24, 2d'],
].map(lines => lines.join('\n'));
