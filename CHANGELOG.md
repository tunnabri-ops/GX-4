# Changelog

## 1.0.0

- Deterministic structured extraction with exact character spans, line/column and context for every value.
- Five templates (invoice, job, meeting, support, contact) and custom JSON schemas.
- Sixteen field types: email, URL, phone, date, time, money, percent, number, IP, UUID, hashtag, mention, quoted, label, dictionary and regex.
- Grounding verifier for claimed values (for example LLM output): exact, case-insensitive, whitespace-normalised, fuzzy or ungrounded.
- Precision/recall/F1 evaluation against a gold set.
- JSON, CSV, JSONL and annotated-HTML export; long-text chunking with overlap.
- CLI, local web studio on 127.0.0.1 and an MCP stdio server (5 tools). Zero dependencies.
