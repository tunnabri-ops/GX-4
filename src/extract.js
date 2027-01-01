'use strict';
/*
 * GX-4 core: deterministic structured extraction with source grounding.
 * Every extraction carries the exact character span it came from, so a
 * human (or a test) can verify it against the original text. No model,
 * no API key, no network.
 */

const MONTHS = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6,
  july: 7, august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9,
  oct: 10, nov: 11, dec: 12
};

const CURRENCIES = {
  $: 'USD', '€': 'EUR', '£': 'GBP', '৳': 'BDT', '₹': 'INR', '¥': 'JPY',
  USD: 'USD', EUR: 'EUR', GBP: 'GBP', BDT: 'BDT', INR: 'INR', JPY: 'JPY',
  CAD: 'CAD', AUD: 'AUD', CHF: 'CHF', CNY: 'CNY'
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lineColumn(text, index) {
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < index && i < text.length; i++) {
    if (text[i] === '\n') { line++; lastBreak = i; }
  }
  return { line, column: index - lastBreak };
}

function contextOf(text, start, end, radius = 40) {
  const a = Math.max(0, start - radius);
  const b = Math.min(text.length, end + radius);
  return (a > 0 ? '…' : '') + text.slice(a, b).replace(/\s+/g, ' ').trim() +
    (b < text.length ? '…' : '');
}

function isoDate(y, m, d) {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/* Built-in extractors. Each returns raw matches: {value, normalized, start, end, confidence} */
const BUILTINS = {
  email: {
    confidence: 0.98,
    find(text) {
      return matchAll(text, /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
        (m) => m[0].toLowerCase());
    }
  },
  url: {
    confidence: 0.97,
    find(text) {
      const out = [];
      const re = /https?:\/\/[^\s<>"')\]]+/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        // Sentence punctuation after a link is not part of the link, and
        // the span must not claim it either.
        const value = m[0].replace(/[.,;:!?]+$/, '');
        out.push({ value, normalized: value, start: m.index, end: m.index + value.length });
      }
      return out;
    }
  },
  phone: {
    confidence: 0.9,
    find(text) {
      const out = [];
      const re = /(?<![\w.])(?:\+\d{1,3}[\s-]?)?(?:\(\d{2,4}\)[\s-]?)?\d{3,5}[\s-]\d{3,4}(?:[\s-]\d{3,4})?(?![\w.])/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const digits = m[0].replace(/\D/g, '');
        if (digits.length < 7 || digits.length > 15) continue;
        out.push({ value: m[0], normalized: (m[0].startsWith('+') ? '+' : '') + digits, start: m.index, end: m.index + m[0].length });
      }
      return out;
    }
  },
  date: {
    confidence: 0.95,
    find(text) {
      const out = [];
      const push = (value, norm, start) => {
        if (norm) out.push({ value, normalized: norm, start, end: start + value.length });
      };
      let m;
      const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
      while ((m = iso.exec(text)) !== null) push(m[0], isoDate(+m[1], +m[2], +m[3]), m.index);
      // Day-first slash/dot dates: 31/12/2026. Ambiguous dates are read day-first.
      const slash = /\b(\d{1,2})[/.](\d{1,2})[/.](\d{4})\b/g;
      while ((m = slash.exec(text)) !== null) push(m[0], isoDate(+m[3], +m[2], +m[1]), m.index);
      const monthFirst = /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,\s*(\d{4})\b/gi;
      while ((m = monthFirst.exec(text)) !== null) {
        push(m[0], isoDate(+m[3], MONTHS[m[1].toLowerCase()], +m[2]), m.index);
      }
      const dayFirst = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+(\d{4})\b/gi;
      while ((m = dayFirst.exec(text)) !== null) {
        push(m[0], isoDate(+m[3], MONTHS[m[2].toLowerCase()], +m[1]), m.index);
      }
      return out;
    }
  },
  time: {
    confidence: 0.92,
    find(text) {
      const out = [];
      const re = /\b(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\s*(am|pm))?\b/gi;
      let m;
      while ((m = re.exec(text)) !== null) {
        let h = +m[1];
        const min = +m[2];
        if (min > 59 || h > 24 || (m[3] && Number(m[3]) > 59)) continue;
        if (h === 24 && (min !== 0 || (m[3] && Number(m[3]) !== 0))) continue;
        if (m[4]) {
          if (h < 1 || h > 12) continue;
          if (/pm/i.test(m[4]) && h !== 12) h += 12;
          if (/am/i.test(m[4]) && h === 12) h = 0;
        }
        const norm = `${String(h).padStart(2, '0')}:${m[2]}${m[3] ? ':' + m[3] : ''}`;
        out.push({ value: m[0], normalized: norm, start: m.index, end: m.index + m[0].length });
      }
      return out;
    }
  },
  money: {
    confidence: 0.95,
    find(text) {
      const out = [];
      const amount = String.raw`\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?`;
      const symbolFirst = new RegExp(`([$€£৳₹¥])\\s?(${amount})`, 'g');
      const codeFirst = new RegExp(`\\b(USD|EUR|GBP|BDT|INR|JPY|CAD|AUD|CHF|CNY)\\s(${amount})`, 'g');
      const codeAfter = new RegExp(`(${amount})\\s(USD|EUR|GBP|BDT|INR|JPY|CAD|AUD|CHF|CNY|taka)\\b`, 'gi');
      let m;
      const add = (value, cur, amt, start) => out.push({
        value, start, end: start + value.length,
        normalized: { amount: Number(String(amt).replace(/,/g, '')), currency: CURRENCIES[cur] || cur.toUpperCase() }
      });
      while ((m = symbolFirst.exec(text)) !== null) add(m[0], m[1], m[2], m.index);
      while ((m = codeFirst.exec(text)) !== null) add(m[0], m[1], m[2], m.index);
      while ((m = codeAfter.exec(text)) !== null) {
        add(m[0], /taka/i.test(m[2]) ? 'BDT' : m[2], m[1], m.index);
      }
      return out;
    }
  },
  percent: {
    confidence: 0.95,
    find(text) {
      return matchAll(text, /\d+(?:\.\d+)?\s?%/g, (m) => Number(m[0].replace(/[\s%]/g, '')));
    }
  },
  duration: {
    confidence: 0.9,
    find(text) {
      const units = {
        second: ['second', 1 / 60], seconds: ['second', 1 / 60], sec: ['second', 1 / 60], secs: ['second', 1 / 60],
        minute: ['minute', 1], minutes: ['minute', 1], min: ['minute', 1], mins: ['minute', 1],
        hour: ['hour', 60], hours: ['hour', 60], hr: ['hour', 60], hrs: ['hour', 60],
        day: ['day', 1440], days: ['day', 1440],
        week: ['week', 10080], weeks: ['week', 10080]
      };
      const out = [];
      const re = /(?<![\w.])(\d+(?:\.\d+)?)\s*(seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?)\b/gi;
      let m;
      while ((m = re.exec(text)) !== null) {
        const [unit, perMinute] = units[m[2].toLowerCase()];
        const amount = Number(m[1]);
        out.push({
          value: m[0], start: m.index, end: m.index + m[0].length,
          normalized: { amount, unit, minutes: Math.round(amount * perMinute * 100) / 100 }
        });
      }
      return out;
    }
  },
  number: {
    confidence: 0.7,
    find(text) {
      return matchAll(text, /(?<![\w.])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![\w.])-?\d+\.\d+(?![\w.])|(?<![\w.])-?\d+(?![\w.])/g,
        (m) => Number(m[0].replace(/,/g, '')));
    }
  },
  ip: {
    confidence: 0.96,
    find(text) {
      return matchAll(text, /\b(?:\d{1,3}\.){3}\d{1,3}\b/g, (m) => m[0])
        .filter((r) => r.value.split('.').every((p) => Number(p) <= 255));
    }
  },
  uuid: {
    confidence: 0.99,
    find(text) {
      return matchAll(text, /\b[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/g,
        (m) => m[0].toLowerCase());
    }
  },
  hashtag: {
    confidence: 0.95,
    find(text) { return matchAll(text, /#[\p{L}\p{N}_]+/gu, (m) => m[0].toLowerCase()); }
  },
  mention: {
    confidence: 0.9,
    find(text) { return matchAll(text, /(?<![\w.])@[\p{L}\p{N}_.-]+/gu, (m) => m[0].toLowerCase()); }
  },
  quoted: {
    confidence: 0.85,
    find(text) {
      const out = [];
      const re = /"([^"\n]{2,200})"|“([^”\n]{2,200})”/g;
      let m;
      while ((m = re.exec(text)) !== null) {
        const inner = m[1] !== undefined ? m[1] : m[2];
        const start = m.index + m[0].indexOf(inner);
        out.push({ value: inner, normalized: inner.trim(), start, end: start + inner.length });
      }
      return out;
    }
  }
};

function matchAll(text, re, normalize) {
  const out = [];
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[0] === '') { re.lastIndex++; continue; }
    out.push({ value: m[0], normalized: normalize(m), start: m.index, end: m.index + m[0].length });
  }
  return out;
}

const FIELD_TYPES = Object.keys(BUILTINS).concat(['label', 'dictionary', 'regex']);

const TEMPLATES = {
  invoice: {
    name: 'invoice',
    description: 'Invoice number, dates, totals, tax and contact details.',
    fields: [
      { name: 'invoice_number', type: 'label', labels: ['Invoice No', 'Invoice Number', 'Invoice #', 'Invoice'], required: true },
      { name: 'issued_on', type: 'label', labels: ['Issued', 'Issue Date', 'Date'], required: false },
      { name: 'due_on', type: 'label', labels: ['Due Date', 'Due'], required: false },
      { name: 'total', type: 'label', labels: ['Total Due', 'Grand Total', 'Total'], required: true },
      { name: 'amounts', type: 'money', multiple: true },
      { name: 'dates', type: 'date', multiple: true },
      { name: 'email', type: 'email' },
      { name: 'website', type: 'url' }
    ]
  },
  job: {
    name: 'job',
    description: 'Role, location, salary, deadline and contact from a job posting.',
    fields: [
      { name: 'role', type: 'label', labels: ['Role', 'Position', 'Job Title', 'Title'], required: true },
      { name: 'location', type: 'label', labels: ['Location'], required: false },
      { name: 'salary', type: 'label', labels: ['Salary', 'Pay', 'Compensation'], required: false },
      { name: 'deadline', type: 'label', labels: ['Deadline', 'Apply By', 'Closing Date'], required: false },
      { name: 'amounts', type: 'money', multiple: true },
      { name: 'dates', type: 'date', multiple: true },
      { name: 'email', type: 'email' },
      { name: 'apply_url', type: 'url' }
    ]
  },
  meeting: {
    name: 'meeting',
    description: 'Date, time, attendees, decisions and action owners from meeting notes.',
    fields: [
      { name: 'date', type: 'date', required: true },
      { name: 'time', type: 'time' },
      { name: 'attendees', type: 'label', labels: ['Attendees', 'Present', 'Participants'], required: false },
      { name: 'decision', type: 'label', labels: ['Decision', 'Decided'], multiple: true },
      { name: 'action', type: 'label', labels: ['Action', 'Todo', 'To Do', 'Next Step'], multiple: true },
      { name: 'mentions', type: 'mention', multiple: true },
      { name: 'links', type: 'url', multiple: true }
    ]
  },
  support: {
    name: 'support',
    description: 'Ticket id, priority, customer contact and quoted error from a support message.',
    fields: [
      { name: 'ticket', type: 'label', labels: ['Ticket', 'Ticket ID', 'Case', 'Reference'], required: true },
      { name: 'priority', type: 'dictionary', values: ['critical', 'urgent', 'high', 'medium', 'low'], required: false },
      { name: 'email', type: 'email', required: true },
      { name: 'phone', type: 'phone' },
      { name: 'error_message', type: 'quoted', multiple: true },
      { name: 'links', type: 'url', multiple: true }
    ]
  },
  contact: {
    name: 'contact',
    description: 'Every way to reach someone mentioned in a block of text.',
    fields: [
      { name: 'emails', type: 'email', multiple: true, required: true },
      { name: 'phones', type: 'phone', multiple: true },
      { name: 'websites', type: 'url', multiple: true },
      { name: 'handles', type: 'mention', multiple: true }
    ]
  }
};

function validateSchema(schema) {
  const errors = [];
  const warnings = [];
  if (!schema || typeof schema !== 'object') {
    return { ok: false, errors: ['schema must be an object'], warnings };
  }
  if (!Array.isArray(schema.fields) || schema.fields.length === 0) {
    errors.push('schema.fields must be a non-empty array');
    return { ok: false, errors, warnings };
  }
  const seen = new Set();
  schema.fields.forEach((field, i) => {
    const where = `fields[${i}]`;
    if (!field || typeof field !== 'object') { errors.push(`${where} must be an object`); return; }
    if (!field.name || !/^[A-Za-z][A-Za-z0-9_]*$/.test(field.name)) {
      errors.push(`${where}.name must start with a letter and contain only letters, digits, underscores`);
    } else if (seen.has(field.name)) {
      errors.push(`${where}.name "${field.name}" is duplicated`);
    } else seen.add(field.name);
    if (!FIELD_TYPES.includes(field.type)) {
      errors.push(`${where}.type "${field.type}" is not one of: ${FIELD_TYPES.join(', ')}`);
      return;
    }
    if (field.type === 'label' && (!Array.isArray(field.labels) || field.labels.length === 0)) {
      errors.push(`${where} of type label needs a non-empty labels array`);
    }
    if (field.type === 'dictionary' && (!Array.isArray(field.values) || field.values.length === 0)) {
      errors.push(`${where} of type dictionary needs a non-empty values array`);
    }
    if (field.type === 'regex') {
      if (!field.pattern) errors.push(`${where} of type regex needs a pattern`);
      else {
        try { new RegExp(field.pattern); } catch (e) { errors.push(`${where}.pattern does not compile: ${e.message}`); }
        if (/\((\?<?[=!])/.test(field.pattern)) warnings.push(`${where}.pattern uses lookaround; keep it simple for predictable spans`);
      }
    }
    if (field.type === 'number' && !field.multiple) {
      warnings.push(`${where} is a bare number field; it will match the first number in the text`);
    }
  });
  return { ok: errors.length === 0, errors, warnings };
}

function resolveSchema(schemaOrName) {
  if (typeof schemaOrName === 'string') {
    const t = TEMPLATES[schemaOrName];
    if (!t) throw new Error(`unknown template "${schemaOrName}". Available: ${Object.keys(TEMPLATES).join(', ')}`);
    return t;
  }
  return schemaOrName;
}

function labelMatches(text, field) {
  const out = [];
  for (const label of field.labels) {
    const re = new RegExp(
      `(?:^|\\n)[ \\t]*${escapeRegExp(label)}[ \\t]*[:#-][ \\t]*([^\\n]+)`, 'gi');
    let m;
    while ((m = re.exec(text)) !== null) {
      const raw = m[1].replace(/[ \t]+$/, '');
      if (!raw.trim()) continue;
      const start = m.index + m[0].indexOf(m[1]);
      out.push({ value: raw.trim(), normalized: raw.trim(), start, end: start + raw.trim().length });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

function dictionaryMatches(text, field) {
  const out = [];
  for (const value of field.values) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(value)}(?![\\p{L}\\p{N}_])`, 'giu');
    let m;
    while ((m = re.exec(text)) !== null) {
      out.push({ value: m[0], normalized: value, start: m.index, end: m.index + m[0].length });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

function regexMatches(text, field) {
  const flags = new Set((field.flags || 'g').split(''));
  flags.add('g');
  flags.delete('y');
  const re = new RegExp(field.pattern, [...flags].join(''));
  const group = field.group || 0;
  const out = [];
  let m;
  let guard = 0;
  while ((m = re.exec(text)) !== null && guard++ < 10000) {
    const value = m[group];
    if (value === undefined || value === '') { if (m[0] === '') re.lastIndex++; continue; }
    const start = m.index + m[0].indexOf(value);
    out.push({ value, normalized: value.trim(), start, end: start + value.length });
  }
  return out;
}

function fieldMatches(text, field) {
  if (field.type === 'label') return labelMatches(text, field).map((r) => ({ ...r, confidence: 0.9 }));
  if (field.type === 'dictionary') return dictionaryMatches(text, field).map((r) => ({ ...r, confidence: 0.85 }));
  if (field.type === 'regex') return regexMatches(text, field).map((r) => ({ ...r, confidence: 0.8 }));
  const builtin = BUILTINS[field.type];
  return builtin.find(text).map((r) => ({ ...r, confidence: builtin.confidence }));
}

/*
 * Extract structured fields from text. Schema order is priority: when two
 * fields claim overlapping spans, the earlier field (then the longer span)
 * wins and the loser is dropped, never silently merged.
 */
function extract(text, schemaOrName, options = {}) {
  const schema = resolveSchema(schemaOrName);
  const check = validateSchema(schema);
  if (!check.ok) throw new Error(`invalid schema: ${check.errors.join('; ')}`);
  const source = String(text == null ? '' : text);

  const candidates = [];
  schema.fields.forEach((field, priority) => {
    let matches = fieldMatches(source, field);
    // Dedupe identical spans inside one field, keep first.
    const seen = new Set();
    matches = matches.filter((r) => {
      const key = `${r.start}:${r.end}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    if (!field.multiple) matches = matches.slice(0, 1);
    for (const r of matches) candidates.push({ field: field.name, type: field.type, priority, ...r });
  });

  candidates.sort((a, b) =>
    a.priority - b.priority || (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  const accepted = [];
  for (const c of candidates) {
    if (accepted.some((a) => c.start < a.end && a.start < c.end)) continue;
    accepted.push(c);
  }
  accepted.sort((a, b) => a.start - b.start);

  const extractions = accepted.map((c) => {
    const { line, column } = lineColumn(source, c.start);
    return {
      field: c.field,
      type: c.type,
      value: c.value,
      normalized: c.normalized,
      start: c.start,
      end: c.end,
      line,
      column,
      confidence: c.confidence,
      context: contextOf(source, c.start, c.end, options.contextRadius)
    };
  });

  const byField = {};
  for (const e of extractions) {
    if (!byField[e.field]) byField[e.field] = [];
    byField[e.field].push(e.normalized);
  }
  const record = {};
  for (const field of schema.fields) {
    const values = byField[field.name] || [];
    record[field.name] = field.multiple ? values : (values.length ? values[0] : null);
  }
  const required = schema.fields.filter((f) => f.required);
  const missing = required.filter((f) => !(byField[f.name] || []).length).map((f) => f.name);
  const found = schema.fields.filter((f) => (byField[f.name] || []).length).length;

  return {
    schema: schema.name || 'custom',
    record,
    extractions,
    summary: {
      fields: schema.fields.length,
      fieldsFound: found,
      extractions: extractions.length,
      required: required.length,
      missingRequired: missing,
      completeness: schema.fields.length ? Math.round((found / schema.fields.length) * 100) : 100
    }
  };
}

/* Split long text into overlapping chunks that prefer paragraph breaks. */
function chunkText(text, size = 2000, overlap = 200) {
  const source = String(text || '');
  if (size < 100) throw new Error('chunk size must be at least 100');
  if (overlap < 0 || overlap >= size) throw new Error('overlap must be smaller than chunk size');
  if (source.length <= size) return source ? [{ text: source, start: 0, end: source.length }] : [];
  const chunks = [];
  let start = 0;
  while (start < source.length) {
    let end = Math.min(source.length, start + size);
    if (end < source.length) {
      const breakAt = source.lastIndexOf('\n\n', end);
      if (breakAt > start + size * 0.5) end = breakAt;
    }
    chunks.push({ text: source.slice(start, end), start, end });
    if (end >= source.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

/*
 * Ground claimed extractions (for example values an LLM returned) against
 * the source text. Each claim is aligned exactly, case-insensitively, with
 * whitespace normalised, fuzzily by token overlap, or reported ungrounded.
 * An ungrounded claim is one that does not appear in the source at all.
 */
function ground(text, claims) {
  const source = String(text || '');
  const items = normaliseClaims(claims);
  const lower = source.toLowerCase();
  const squashed = squashWithMap(source);

  const results = items.map((claim) => {
    const value = String(claim.value == null ? '' : claim.value);
    const base = { field: claim.field || 'value', value };
    if (!value.trim()) return { ...base, status: 'ungrounded', start: null, end: null, score: 0 };

    let at = source.indexOf(value);
    if (at !== -1) return grounded(base, 'exact', at, at + value.length, 1, source);
    at = lower.indexOf(value.toLowerCase());
    if (at !== -1) return grounded(base, 'case-insensitive', at, at + value.length, 0.98, source);

    const needle = squash(value);
    const sAt = squashed.text.indexOf(needle);
    if (sAt !== -1 && needle.length) {
      const start = squashed.map[sAt];
      const end = squashed.map[sAt + needle.length - 1] + 1;
      return grounded(base, 'whitespace-normalised', start, end, 0.95, source);
    }

    const fuzzy = fuzzyAlign(source, value);
    if (fuzzy) return grounded(base, 'fuzzy', fuzzy.start, fuzzy.end, fuzzy.score, source);
    return { ...base, status: 'ungrounded', start: null, end: null, score: 0 };
  });

  const counts = { exact: 0, 'case-insensitive': 0, 'whitespace-normalised': 0, fuzzy: 0, ungrounded: 0 };
  for (const r of results) counts[r.status]++;
  return {
    results,
    summary: {
      total: results.length,
      grounded: results.length - counts.ungrounded,
      ungrounded: counts.ungrounded,
      byStatus: counts,
      groundingRate: results.length
        ? Math.round(((results.length - counts.ungrounded) / results.length) * 100) : 100
    }
  };
}

function grounded(base, status, start, end, score, source) {
  const { line, column } = lineColumn(source, start);
  return {
    ...base, status, start, end, line, column,
    score: Math.round(score * 100) / 100,
    matchedText: source.slice(start, end)
  };
}

function normaliseClaims(claims) {
  if (Array.isArray(claims)) {
    return claims.map((c) => (c && typeof c === 'object' && 'value' in c)
      ? { field: c.field || c.name || 'value', value: c.value }
      : { field: 'value', value: c });
  }
  if (claims && typeof claims === 'object') {
    const out = [];
    for (const [field, value] of Object.entries(claims)) {
      if (Array.isArray(value)) value.forEach((v) => out.push({ field, value: v }));
      else if (value !== null && value !== undefined) out.push({ field, value });
    }
    return out;
  }
  throw new Error('claims must be an array of {field, value} or an object of field -> value');
}

function squash(s) {
  return String(s).toLowerCase().replace(/\s+/g, ' ').trim();
}

function squashWithMap(source) {
  let text = '';
  const map = [];
  let pendingSpace = -1;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      if (text.length && pendingSpace === -1) pendingSpace = i;
      continue;
    }
    if (pendingSpace !== -1) { text += ' '; map.push(pendingSpace); pendingSpace = -1; }
    text += ch.toLowerCase();
    map.push(i);
  }
  return { text, map };
}

function tokens(s) {
  return String(s).toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

/* Best window of source tokens covering at least 75% of the claim's tokens. */
function fuzzyAlign(source, value) {
  const claimTokens = tokens(value);
  if (claimTokens.length < 3) return null;
  const sourceTokens = [];
  const re = /[\p{L}\p{N}]+/gu;
  let m;
  while ((m = re.exec(source)) !== null) {
    sourceTokens.push({ token: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length });
  }
  const needed = new Map();
  for (const t of claimTokens) needed.set(t, (needed.get(t) || 0) + 1);
  let best = null;
  const windowSize = claimTokens.length * 2;
  for (let i = 0; i < sourceTokens.length; i++) {
    const have = new Map();
    let matched = 0;
    for (let j = i; j < Math.min(sourceTokens.length, i + windowSize); j++) {
      const t = sourceTokens[j].token;
      const used = have.get(t) || 0;
      if (used < (needed.get(t) || 0)) { matched++; have.set(t, used + 1); }
      const score = matched / claimTokens.length;
      if (score >= 0.75 && (!best || score > best.score ||
          (score === best.score && j - i < best.span))) {
        best = { score, span: j - i, start: sourceTokens[i].start, end: sourceTokens[j].end };
      }
    }
  }
  return best ? { start: best.start, end: best.end, score: Math.round(best.score * 90) / 100 } : null;
}

/* Precision / recall / F1 per field against a gold set of {field, value}. */
function evaluate(predicted, gold) {
  const pred = normaliseClaims(predicted);
  const truth = normaliseClaims(gold);
  const key = (c) => `${c.field}::${squash(
    c.value && typeof c.value === 'object' ? JSON.stringify(c.value) : c.value)}`;
  const fields = [...new Set([...pred, ...truth].map((c) => c.field))].sort();
  const perField = {};
  let tp = 0; let fp = 0; let fn = 0;
  for (const field of fields) {
    const p = pred.filter((c) => c.field === field).map(key);
    const g = truth.filter((c) => c.field === field).map(key);
    const remaining = [...g];
    let hit = 0;
    for (const item of p) {
      const at = remaining.indexOf(item);
      if (at !== -1) { hit++; remaining.splice(at, 1); }
    }
    const fTp = hit;
    const fFp = p.length - hit;
    const fFn = g.length - hit;
    tp += fTp; fp += fFp; fn += fFn;
    perField[field] = { tp: fTp, fp: fFp, fn: fFn, ...prf(fTp, fFp, fFn) };
  }
  return { perField, overall: { tp, fp, fn, ...prf(tp, fp, fn) } };
}

function prf(tp, fp, fn) {
  const precision = tp + fp ? tp / (tp + fp) : 1;
  const recall = tp + fn ? tp / (tp + fn) : 1;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  const round = (n) => Math.round(n * 1000) / 1000;
  return { precision: round(precision), recall: round(recall), f1: round(f1) };
}

function toJSONL(extractions) {
  return extractions.map((e) => JSON.stringify(e)).join('\n') + (extractions.length ? '\n' : '');
}

function csvCell(v) {
  const s = v && typeof v === 'object' ? JSON.stringify(v) : String(v == null ? '' : v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCSV(extractions) {
  const head = 'field,type,value,normalized,start,end,line,column,confidence';
  const rows = extractions.map((e) => [e.field, e.type, e.value, e.normalized,
    e.start, e.end, e.line, e.column, e.confidence].map(csvCell).join(','));
  return [head, ...rows].join('\n') + '\n';
}

/* Standalone HTML with every extraction highlighted in place. */
function annotatedHTML(text, extractions, title = 'GX-4 annotated extraction') {
  const source = String(text || '');
  const sorted = [...extractions].sort((a, b) => a.start - b.start);
  let body = '';
  let cursor = 0;
  for (const e of sorted) {
    if (e.start < cursor) continue;
    body += escapeHtml(source.slice(cursor, e.start));
    body += `<mark data-field="${escapeHtml(e.field)}" title="${escapeHtml(e.field)} (${e.start}–${e.end})">${escapeHtml(source.slice(e.start, e.end))}</mark>`;
    cursor = e.end;
  }
  body += escapeHtml(source.slice(cursor));
  const rows = sorted.map((e) =>
    `<tr><td>${escapeHtml(e.field)}</td><td>${escapeHtml(e.value)}</td><td>${e.start}–${e.end}</td><td>${e.line}:${e.column}</td></tr>`).join('\n');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;margin:2rem auto;max-width:52rem;padding:0 1rem;line-height:1.6}
pre{white-space:pre-wrap;background:#f6f6f4;border:1px solid #ddd;border-radius:8px;padding:1rem}
mark{background:#ffe58a;border-radius:3px;padding:0 2px}
table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:.35rem .6rem;text-align:left}</style>
</head><body><h1>${escapeHtml(title)}</h1>
<pre>${body}</pre>
<table><thead><tr><th>Field</th><th>Value</th><th>Span</th><th>Line:Col</th></tr></thead>
<tbody>${rows}</tbody></table>
</body></html>\n`;
}

module.exports = {
  BUILTINS, FIELD_TYPES, TEMPLATES,
  validateSchema, resolveSchema, extract, chunkText,
  ground, evaluate, toJSONL, toCSV, annotatedHTML, escapeHtml
};
