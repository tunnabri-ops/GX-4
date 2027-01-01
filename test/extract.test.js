'use strict';
const assert = require('node:assert');
const core = require('../src/extract');
const { createServer } = require('../src/server');
const mcp = require('../src/mcp');

let passed = 0;
let failed = 0;
const queue = [];
function test(name, fn) { queue.push([name, fn]); }

const INVOICE = `Invoice No: INV-2026-041
Issued: 1 December 2026
Due Date: 31/12/2026
Total: $1,250.00 (includes 10% tax)
Questions: billing@example.com or https://example.com/invoices
Call us on +880 1712-345678`;

test('invoice template extracts labelled and typed fields', () => {
  const r = core.extract(INVOICE, 'invoice');
  assert.strictEqual(r.record.invoice_number, 'INV-2026-041');
  assert.strictEqual(r.record.total, '$1,250.00 (includes 10% tax)');
  assert.strictEqual(r.record.email, 'billing@example.com');
  assert.deepStrictEqual(r.summary.missingRequired, []);
  assert.ok(r.summary.completeness >= 75);
});

test('every extraction span slices back to its value', () => {
  const r = core.extract(INVOICE, 'invoice');
  for (const e of r.extractions) {
    assert.strictEqual(INVOICE.slice(e.start, e.end), e.value, e.field);
    assert.ok(e.line >= 1 && e.column >= 1);
    assert.ok(e.context.includes(e.value.split(' ')[0]));
  }
});

test('dates normalise to ISO in all supported shapes', () => {
  const r = core.extract('A 2026-01-05 B 05/01/2026 C January 5, 2026 D 5 January 2026 E 31/02/2026',
    { fields: [{ name: 'dates', type: 'date', multiple: true }] });
  assert.deepStrictEqual(r.record.dates,
    ['2026-01-05', '2026-01-05', '2026-01-05', '2026-01-05']);
});

test('money normalises amount and currency, incl. taka', () => {
  const r = core.extract('Pay $1,250.50 or 5000 taka or EUR 90',
    { fields: [{ name: 'amounts', type: 'money', multiple: true }] });
  assert.deepStrictEqual(r.record.amounts, [
    { amount: 1250.5, currency: 'USD' },
    { amount: 5000, currency: 'BDT' },
    { amount: 90, currency: 'EUR' }
  ]);
});

test('email, url, phone, percent, ip, uuid, hashtag, mention', () => {
  const text = 'Mail A@Example.com, see https://x.dev/a, call +1 415-555-0132, ' +
    'up 12.5%, host 192.168.0.1 not 999.1.1.1, id 123e4567-e89b-12d3-a456-426614174000, #Launch @team';
  const r = core.extract(text, { fields: [
    { name: 'email', type: 'email' }, { name: 'url', type: 'url' },
    { name: 'phone', type: 'phone' }, { name: 'pct', type: 'percent' },
    { name: 'ips', type: 'ip', multiple: true }, { name: 'uuid', type: 'uuid' },
    { name: 'tag', type: 'hashtag' }, { name: 'who', type: 'mention' }
  ] });
  assert.strictEqual(r.record.email, 'a@example.com');
  assert.strictEqual(r.record.phone, '+14155550132');
  assert.strictEqual(r.record.pct, 12.5);
  assert.deepStrictEqual(r.record.ips, ['192.168.0.1']);
  assert.strictEqual(r.record.tag, '#launch');
  assert.strictEqual(r.record.who, '@team');
});

test('time normalises am/pm', () => {
  const r = core.extract('Meet 9:30 am, again 12:00 pm, late 23:45',
    { fields: [{ name: 'times', type: 'time', multiple: true }] });
  assert.deepStrictEqual(r.record.times, ['09:30', '12:00', '23:45']);
});

test('label fields capture the rest of the line only', () => {
  const r = core.extract('Role: Senior Engineer\nLocation: Dhaka, Bangladesh\nOther: x', 'job');
  assert.strictEqual(r.record.role, 'Senior Engineer');
  assert.strictEqual(r.record.location, 'Dhaka, Bangladesh');
});

test('dictionary fields match whole words case-insensitively', () => {
  const r = core.extract('This is URGENT, not lowly', 'support');
  assert.strictEqual(r.record.priority, 'urgent');
});

test('custom regex field with capture group', () => {
  const r = core.extract('order ORD-8841 shipped', { fields: [
    { name: 'order', type: 'regex', pattern: 'ORD-(\\d+)', group: 1 }
  ] });
  assert.strictEqual(r.record.order, '8841');
  assert.strictEqual(r.extractions[0].value, '8841');
});

test('schema order wins overlapping spans', () => {
  const r = core.extract('Total: $50', { fields: [
    { name: 'total', type: 'label', labels: ['Total'] },
    { name: 'amounts', type: 'money', multiple: true }
  ] });
  assert.strictEqual(r.record.total, '$50');
  assert.deepStrictEqual(r.record.amounts, []);
});

test('missing required fields are reported', () => {
  const r = core.extract('hello world', 'invoice');
  assert.deepStrictEqual(r.summary.missingRequired.sort(), ['invoice_number', 'total']);
  assert.strictEqual(r.record.email, null);
});

test('schema validation catches bad types, duplicates, broken regex', () => {
  const bad = core.validateSchema({ fields: [
    { name: 'a', type: 'nope' }, { name: 'a', type: 'email' },
    { name: 'b', type: 'regex', pattern: '(' }, { name: 'c', type: 'label' }
  ] });
  assert.strictEqual(bad.ok, false);
  assert.ok(bad.errors.length >= 4);
  assert.strictEqual(core.validateSchema(core.TEMPLATES.invoice).ok, true);
  assert.throws(() => core.extract('x', 'no-such-template'), /unknown template/);
});

test('grounding: exact, case, whitespace, fuzzy and ungrounded', () => {
  const text = 'The total due is $1,250.00 payable by 31 December 2026 to Acme Ltd.';
  const r = core.ground(text, [
    { field: 'total', value: '$1,250.00' },
    { field: 'payee', value: 'acme ltd' },
    { field: 'phrase', value: 'total   due\nis' },
    { field: 'date', value: 'payable by December 31 2026' },
    { field: 'invented', value: 'discount code SAVE50' }
  ]);
  const byField = Object.fromEntries(r.results.map((x) => [x.field, x]));
  assert.strictEqual(byField.total.status, 'exact');
  assert.strictEqual(text.slice(byField.total.start, byField.total.end), '$1,250.00');
  assert.strictEqual(byField.payee.status, 'case-insensitive');
  assert.strictEqual(byField.phrase.status, 'whitespace-normalised');
  assert.strictEqual(byField.date.status, 'fuzzy');
  assert.strictEqual(byField.invented.status, 'ungrounded');
  assert.strictEqual(byField.invented.start, null);
  assert.strictEqual(r.summary.groundingRate, 80);
});

test('grounding accepts an object of field to value', () => {
  const r = core.ground('email me at a@b.co', { email: 'a@b.co', missing: 'zzz' });
  assert.strictEqual(r.summary.grounded, 1);
  assert.strictEqual(r.summary.ungrounded, 1);
});

test('evaluate computes precision, recall and F1 per field', () => {
  const r = core.evaluate(
    [{ field: 'email', value: 'a@b.co' }, { field: 'email', value: 'wrong@b.co' }],
    [{ field: 'email', value: 'a@b.co' }, { field: 'email', value: 'c@d.co' }]);
  assert.deepStrictEqual(
    [r.overall.tp, r.overall.fp, r.overall.fn], [1, 1, 1]);
  assert.strictEqual(r.overall.precision, 0.5);
  assert.strictEqual(r.overall.recall, 0.5);
  assert.strictEqual(r.overall.f1, 0.5);
});

test('chunking overlaps and covers the whole text', () => {
  const text = ('Paragraph one is here.\n\n' + 'x'.repeat(500) + '\n\n').repeat(6);
  const chunks = core.chunkText(text, 800, 100);
  assert.ok(chunks.length > 2);
  assert.strictEqual(chunks[0].start, 0);
  assert.strictEqual(chunks[chunks.length - 1].end, text.length);
  for (const c of chunks) assert.strictEqual(text.slice(c.start, c.end), c.text);
  assert.throws(() => core.chunkText(text, 50), /at least 100/);
});

test('CSV and JSONL exports carry spans', () => {
  const r = core.extract(INVOICE, 'invoice');
  const csv = core.toCSV(r.extractions);
  assert.ok(csv.startsWith('field,type,value,normalized,start,end,line,column,confidence\n'));
  assert.ok(csv.includes('invoice_number'));
  const lines = core.toJSONL(r.extractions).trim().split('\n');
  assert.strictEqual(lines.length, r.extractions.length);
  assert.strictEqual(JSON.parse(lines[0]).field, r.extractions[0].field);
});

test('annotated HTML highlights spans and escapes source markup', () => {
  const text = 'Pay <script>alert(1)</script> $50 to a@b.co';
  const r = core.extract(text, { fields: [
    { name: 'amount', type: 'money' }, { name: 'email', type: 'email' }
  ] });
  const html = core.annotatedHTML(text, r.extractions);
  assert.ok(html.includes('<mark data-field="amount"'));
  assert.ok(!html.includes('<script>alert'));
  assert.ok(html.includes('&lt;script&gt;'));
});

test('quoted error messages extract without the quotes', () => {
  const r = core.extract('Ticket: T-9\nPriority: high\nFrom: user@example.com\nIt says "disk full on node 3"',
    'support');
  assert.strictEqual(r.record.ticket, 'T-9');
  assert.deepStrictEqual(r.record.error_message, ['disk full on node 3']);
});

test('MCP tools list and call work', () => {
  const list = mcp.handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.strictEqual(list.result.tools.length, 5);
  const call = mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call',
    params: { name: 'extract', arguments: { text: INVOICE, template: 'invoice' } } });
  const data = JSON.parse(call.result.content[0].text);
  assert.strictEqual(data.record.invoice_number, 'INV-2026-041');
});

test('HTTP studio API extracts, grounds and lists templates', async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const templates = await (await fetch(`${base}/api/templates`)).json();
    assert.ok(templates.templates.some((t) => t.name === 'invoice'));
    const extracted = await (await fetch(`${base}/api/extract`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: INVOICE, template: 'invoice' })
    })).json();
    assert.strictEqual(extracted.record.email, 'billing@example.com');
    const grounded = await (await fetch(`${base}/api/ground`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: INVOICE, claims: [{ field: 'x', value: 'not present' }] })
    })).json();
    assert.strictEqual(grounded.summary.ungrounded, 1);
    const home = await (await fetch(`${base}/`)).text();
    assert.ok(home.includes('GX-4'));
    const traversal = await fetch(`${base}/../src/extract.js`);
    assert.ok([400, 404].includes(traversal.status));
  } finally {
    server.close();
  }
});

test('url spans exclude trailing sentence punctuation', () => {
  const text = 'See https://example.com/path. Or (https://example.com/a), then go.';
  const r = core.extract(text, { name: 't', fields: [{ name: 'links', type: 'url', multiple: true }] });
  assert.deepStrictEqual(r.record.links, ['https://example.com/path', 'https://example.com/a']);
  for (const e of r.extractions) assert.strictEqual(text.slice(e.start, e.end), e.value);
});

test('impossible clock times are not extracted', () => {
  const text = 'from 24:30 to 10:20:99, but 24:00 and 9:05 pm are real';
  const r = core.extract(text, { name: 't', fields: [{ name: 'times', type: 'time', multiple: true }] });
  assert.deepStrictEqual(r.record.times, ['24:00', '21:05']); // record holds normalised values
  for (const e of r.extractions) assert.strictEqual(text.slice(e.start, e.end), e.value);
});

test('duration fields normalise to minutes', () => {
  const text = 'Wait 45 minutes, then 2 hours, or 1.5 days at most.';
  const r = core.extract(text, { name: 't', fields: [{ name: 'waits', type: 'duration', multiple: true }] });
  assert.deepStrictEqual(r.record.waits, [
    { amount: 45, unit: 'minute', minutes: 45 },
    { amount: 2, unit: 'hour', minutes: 120 },
    { amount: 1.5, unit: 'day', minutes: 2160 }
  ]);
  for (const e of r.extractions) assert.strictEqual(text.slice(e.start, e.end), e.value);
  assert.ok(core.FIELD_TYPES.includes('duration'));
});

(async () => {
  for (const [name, fn] of queue) {
    try {
      await fn();
      passed++;
      console.log(`ok - ${name}`);
    } catch (err) {
      failed++;
      console.error(`FAIL - ${name}\n  ${err.message}`);
    }
  }
  console.log(`\n${passed}/${passed + failed} tests passed`);
  if (failed) process.exitCode = 1;
})();
