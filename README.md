# GX-4

Structured extraction with source grounding: every value GX-4 pulls out of a
block of text carries the exact character span it came from, so anyone can
verify it against the original in one look. It runs entirely offline with
zero dependencies — no model, no API key, no network.

GX-4 also verifies extractions produced elsewhere (for example by an LLM):
give it the source text and the claimed values, and it reports which claims
are grounded in the source and which appear nowhere in it.

## Quick start

Requires Node.js 18 or newer. There is nothing to install.

```bash
node bin/cli.js demo
node bin/cli.js extract examples/invoice.txt --template invoice
node bin/cli.js extract examples/invoice.txt --template invoice --format csv
node bin/cli.js serve            # web studio at http://127.0.0.1:4174/
npm test                         # 24 tests
```

Example output (trimmed):

```json
{
  "schema": "invoice",
  "record": {
    "invoice_number": "INV-2026-041",
    "total": "$1,250.00 (includes 10% tax)",
    "email": "billing@example.com"
  },
  "extractions": [
    {
      "field": "invoice_number",
      "value": "INV-2026-041",
      "start": 12,
      "end": 24,
      "line": 1,
      "column": 13,
      "confidence": 0.9
    }
  ]
}
```

`text.slice(start, end)` always returns the extraction's `value`. That is
the grounding guarantee, and the test suite checks it for every extraction.

## Templates

| Template | What it pulls out |
| --- | --- |
| `invoice` | Invoice number, issue/due dates, total, amounts, dates, email, website |
| `job` | Role, location, salary, deadline, amounts, dates, email, apply URL |
| `meeting` | Date, time, attendees, decisions, actions, mentions, links |
| `support` | Ticket id, priority, email, phone, quoted error messages, links |
| `contact` | Every email, phone, website and handle in the text |

## Custom schemas

A schema is a JSON list of fields. Field order is priority: when two fields
claim overlapping spans, the earlier field wins.

```json
{
  "name": "order",
  "fields": [
    { "name": "order_id", "type": "regex", "pattern": "ORD-(\\d+)", "group": 1, "required": true },
    { "name": "status", "type": "dictionary", "values": ["pending", "shipped", "delivered"] },
    { "name": "amounts", "type": "money", "multiple": true },
    { "name": "email", "type": "email" }
  ]
}
```

Field types (17): `email`, `url`, `phone`, `date`, `time`, `money`,
`percent`, `duration` (normalised to minutes), `number`, `ip`, `uuid`, `hashtag`, `mention`, `quoted`, plus
schema-driven `label` (value after `Label:` on a line), `dictionary`
(whole-word value list) and `regex` (with optional capture group).

Values are normalised where that is safe: dates to ISO `YYYY-MM-DD`
(day-first for slash dates), money to `{ amount, currency }` (including
`taka` → `BDT`), times to 24-hour, emails and handles to lower case.
Missing required fields are reported in the summary, never guessed.

## Verifying LLM output

```bash
node bin/cli.js ground source.txt claims.json
```

`claims.json` is an array of `{ "field": "...", "value": "..." }` or an
object of field → value. Each claim is aligned as `exact`,
`case-insensitive`, `whitespace-normalised`, `fuzzy` (at least 75% of its
tokens found in one window) or `ungrounded`, with its span when found. The
command exits non-zero when anything is ungrounded, so it can gate a
pipeline.

## Evaluation and export

```bash
node bin/cli.js evaluate predicted.json gold.json   # precision / recall / F1 per field
node bin/cli.js extract notes.txt --template meeting --format html --out notes.html
node bin/cli.js extract notes.txt --template meeting --format jsonl
node bin/cli.js validate my-schema.json
```

The HTML export is a standalone page with every extraction highlighted in
place and a span table underneath. Long documents can be split with the
library's `chunkText(text, size, overlap)`, which prefers paragraph breaks
and reports each chunk's offset in the original.

## Library use

```js
const gx4 = require('./src/extract');

const result = gx4.extract(text, 'invoice');
const check = gx4.ground(text, [{ field: 'total', value: '$1,250.00' }]);
const score = gx4.evaluate(result.extractions, gold);
```

## MCP server

For coding agents, GX-4 speaks MCP over stdio with five read/generate-only
tools: `extract`, `ground`, `evaluate`, `list_templates`,
`validate_schema`.

```bash
node bin/cli.js mcp
```

## Web studio

`node bin/cli.js serve` starts a local studio on `127.0.0.1` (port 4174 by
default): paste text, pick a template or paste a custom schema, see spans
highlighted in the source, copy or download the JSON, and verify claimed
values against the source. Nothing leaves the machine.

## Honest limits

- Extraction is deterministic pattern matching, not understanding. It finds
  values that look like the field type or sit after a known label; it will
  not infer a total that is only implied, and free-form fields need a
  `label`, `dictionary` or `regex` rule.
- Slash dates are read day-first (`31/12/2026`). A US-style `12/31/2026`
  is rejected as an invalid date rather than silently reinterpreted.
- Phone matching is shape-based; it does not validate against numbering
  plans. Confidence scores are fixed per field type, not probabilities.
- Grounding proves a value appears in the source. It does not prove the
  field label attached to it is correct.
- The studio is API-tested locally; it has not been visually tested in a
  real browser.

## Inspired by

The idea of mapping every extraction back to its exact source span is
modelled on [google/langextract](https://github.com/google/langextract).
GX-4 is an original, deterministic implementation: no code, name or assets
were copied, and it needs no LLM to run.

## License

MIT. See [LICENSE](LICENSE).
