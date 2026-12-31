---
name: gx-4
description: Extract structured fields from text with exact source spans, or verify claimed values (e.g. LLM output) against the source. Use when turning invoices, job posts, meeting notes or support messages into JSON, or when checking that extracted values really appear in the original text.
---

# GX-4

Deterministic structured extraction with source grounding. Zero
dependencies, Node.js 18+, no model or API key.

## Commands

- `node bin/cli.js demo` — built-in invoice example
- `node bin/cli.js templates` — list templates and field types
- `node bin/cli.js extract <file|-> --template invoice|job|meeting|support|contact`
- `node bin/cli.js extract <file> --schema schema.json --format json|csv|jsonl|html`
- `node bin/cli.js ground <text-file> <claims.json>` — exits non-zero if any claim is ungrounded
- `node bin/cli.js evaluate <pred.json> <gold.json>` — precision/recall/F1 per field
- `node bin/cli.js validate <schema.json>`
- `node bin/cli.js serve` — local web studio on 127.0.0.1:4174
- `node bin/cli.js mcp` — MCP stdio server (extract, ground, evaluate, list_templates, validate_schema)

## Rules for agents

- Every extraction's `start`/`end` span slices back to its `value` in the
  source. Quote the span when reporting a value so a human can verify it.
- Schema field order is priority for overlapping spans; put specific
  `label` fields before broad typed fields.
- Slash dates are day-first. Do not reinterpret them.
- A grounded value only proves the text appears in the source, not that
  its field label is right. Say so when it matters.
- Missing required fields are reported, never invented. If a field is
  missing, report that instead of guessing a value.
