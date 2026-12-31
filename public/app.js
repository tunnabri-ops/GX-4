'use strict';
const $ = (id) => document.getElementById(id);
let lastResult = null;

const SAMPLE = `Invoice No: INV-2026-041
Issued: 1 December 2026
Due Date: 31/12/2026
Total: $1,250.00 (includes 10% tax)
Questions: billing@example.com or https://example.com/invoices
Call us on +880 1712-345678`;

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

async function post(path, body) {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `request failed (${res.status})`);
  return data;
}

function highlight(text, spans) {
  const sorted = [...spans].filter((s) => s.start !== null && s.start !== undefined)
    .sort((a, b) => a.start - b.start);
  let html = '';
  let cursor = 0;
  for (const s of sorted) {
    if (s.start < cursor) continue;
    html += escapeHtml(text.slice(cursor, s.start));
    const cls = s.status === 'ungrounded' ? ' class="ungrounded"' : '';
    html += `<mark${cls} title="${escapeHtml(s.field)} (${s.start}–${s.end})">${escapeHtml(text.slice(s.start, s.end))}</mark>`;
    cursor = s.end;
  }
  return html + escapeHtml(text.slice(cursor));
}

function showResult(result) {
  lastResult = result;
  $('highlight').innerHTML = highlight($('text').value, result.extractions);
  $('rows').innerHTML = result.extractions.length
    ? result.extractions.map((e) => `<tr><td>${escapeHtml(e.field)}</td><td>${escapeHtml(e.value)}</td>` +
      `<td>${escapeHtml(typeof e.normalized === 'object' ? JSON.stringify(e.normalized) : e.normalized)}</td>` +
      `<td>${e.start}–${e.end}</td><td>${e.line}:${e.column}</td><td>${e.confidence}</td></tr>`).join('')
    : '<tr><td colspan="6">No extractions found.</td></tr>';
  $('json').textContent = JSON.stringify(result, null, 2);
  const s = result.summary;
  $('status').textContent =
    `${s.extractions} extractions · ${s.fieldsFound}/${s.fields} fields · completeness ${s.completeness}%` +
    (s.missingRequired.length ? ` · missing required: ${s.missingRequired.join(', ')}` : '');
}

async function runExtract() {
  try {
    const body = { text: $('text').value, template: $('template').value };
    const schemaText = $('schema').value.trim();
    if (schemaText) body.schema = JSON.parse(schemaText);
    showResult(await post('/api/extract', body));
  } catch (err) {
    $('status').textContent = `Error: ${err.message}`;
  }
}

async function runGround() {
  try {
    const claims = JSON.parse($('claims').value);
    const result = await post('/api/ground', { text: $('text').value, claims });
    lastResult = result;
    $('highlight').innerHTML = highlight($('text').value, result.results);
    $('rows').innerHTML = result.results.map((r) =>
      `<tr><td>${escapeHtml(r.field)}</td><td>${escapeHtml(r.value)}</td><td>${escapeHtml(r.status)}</td>` +
      `<td>${r.start === null ? '—' : `${r.start}–${r.end}`}</td>` +
      `<td>${r.line ? `${r.line}:${r.column}` : '—'}</td><td>${r.score}</td></tr>`).join('');
    $('json').textContent = JSON.stringify(result, null, 2);
    $('status').textContent =
      `Grounding rate ${result.summary.groundingRate}% · ${result.summary.ungrounded} ungrounded of ${result.summary.total}`;
  } catch (err) {
    $('status').textContent = `Error: ${err.message}`;
  }
}

async function init() {
  const data = await (await fetch('/api/templates')).json();
  $('template').innerHTML = data.templates.map((t) =>
    `<option value="${escapeHtml(t.name)}">${escapeHtml(t.name)} — ${escapeHtml(t.description)}</option>`).join('');
  $('text').value = SAMPLE;
  await runExtract();
}

$('run').addEventListener('click', runExtract);
$('ground').addEventListener('click', runGround);
$('sample').addEventListener('click', () => { $('text').value = SAMPLE; runExtract(); });
$('copy').addEventListener('click', async () => {
  if (lastResult) await navigator.clipboard.writeText(JSON.stringify(lastResult, null, 2));
  $('status').textContent = 'JSON copied.';
});
$('download').addEventListener('click', () => {
  if (!lastResult) return;
  const blob = new Blob([JSON.stringify(lastResult, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'gx4-extraction.json';
  a.click();
  URL.revokeObjectURL(a.href);
});
init().catch((err) => { $('status').textContent = `Error: ${err.message}`; });
