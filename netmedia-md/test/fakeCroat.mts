#!/usr/bin/env node
// Fake `croat serve --stdio` for tests: JSON-RPC 2.0 with LSP Content-Length framing, `croat/check {text}`,
// `croat/checkBatch {items:[{id,text}]}`, `croat/status` and `$/cancelRequest` (a hung request then answers -32800).
// Every edit carries a stable `id`, every variant its offsets. Invented rules only. Magic words in the text: HANG (never
// answers), CRASH (exits), ERR (JSON-RPC error), BADEDIT (offsets that do not match), SLOW (answers after 150 ms).
// `--no-batch` acts as an older croat (checkBatch: method not found). It records nothing and never prints text.
const RULES = [['Nemogu', 'Ne mogu', 'spajanje'], ['tačno', 'točno', 'variant'], ['lijepo ,', 'lijepo,', 'interpunkcija']];
const VARIANTS = [['hleb', 'kruh', 'serbian']];

function check(text: string) {
  const edits = [];
  for (const [from, to, kind] of RULES) {
    for (let i = text.indexOf(from); i >= 0; i = text.indexOf(from, i + from.length)) edits.push({ start: i, end: i + from.length, original: from, replacement: to, kind, id: `${kind}:${from}:${i}` });
  }
  edits.sort((a, b) => a.start - b.start);
  const variants = VARIANTS.filter(([w]) => text.includes(w)).map(([word, suggestion, kind]) => ({ word, kind, suggestion, start: text.indexOf(word), end: text.indexOf(word) + word.length }));
  let out = text;
  for (const e of [...edits].reverse()) out = out.slice(0, e.start) + e.replacement + out.slice(e.end);
  if (text.includes('BADEDIT')) edits.push({ start: 0, end: 3, original: 'zzz', replacement: 'y', kind: 'bad' }, { start: 9999, end: 10000, original: 'q', replacement: 'r', kind: 'bad' });
  return { text: out, edits, variants, engine: 'fake', ms: 1 };
}

const send = (msg: object) => { const b = Buffer.from(JSON.stringify(msg)); process.stdout.write(`Content-Length: ${b.length}\r\n\r\n`); process.stdout.write(b); };
let buf = Buffer.alloc(0);
process.stdin.on('data', (c) => {
  buf = Buffer.concat([buf, c]);
  for (;;) {
    const end = buf.indexOf('\r\n\r\n');
    if (end < 0) return;
    const header = /content-length:\s*(\d+)/i.exec(buf.subarray(0, end).toString());
    if (!header) throw new Error('Missing Content-Length');
    const len = Number(header[1]);
    if (buf.length < end + 4 + len) return;
    const msg = JSON.parse(buf.subarray(end + 4, end + 4 + len).toString('utf8'));
    buf = buf.subarray(end + 4 + len);
    handle(msg);
  }
});
type Request =
  | { method: 'croat/status'; id: number }
  | { method: '$/cancelRequest'; params: { id: number } }
  | { method: 'croat/checkBatch'; id: number; params: { items: { id: string; text: string }[] } }
  | { method: 'croat/check'; id: number; params: { text: string } };

const hung = new Set<number>();
function handle(m: Request) {
  if (m.method === 'croat/status') return send({ jsonrpc: '2.0', id: m.id, result: { ready: true, engine: 'fake' } });
  if (m.method === '$/cancelRequest') {
    if (hung.delete(m.params.id)) send({ jsonrpc: '2.0', id: m.params.id, error: { code: -32800, message: 'cancelled' } });
    return;
  }
  if (m.method === 'croat/checkBatch') {
    if (process.argv.includes('--no-batch')) return send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'method not found' } });
    const items = m.params.items;
    if (items.some((i) => i.text.includes('HANG'))) return void hung.add(m.id);
    return send({ jsonrpc: '2.0', id: m.id, result: { results: items.map((i) => ({ id: i.id, ...check(i.text) })) } });
  }
  if (m.method !== 'croat/check') return;
  const text = m.params.text;
  if (text.includes('HANG')) return void hung.add(m.id);
  if (text.includes('CRASH')) process.exit(1);
  if (text.includes('ERR')) return send({ jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'boom' } });
  const reply = () => send({ jsonrpc: '2.0', id: m.id, result: check(text) });
  if (text.includes('SLOW')) setTimeout(reply, 150); else reply();
}
process.stdin.on('end', () => process.exit(0));
