#!/usr/bin/env node
'use strict';
const fs = require('node:fs');
const core = require('../src/extract');
const { serve } = require('../src/server');
const mcp = require('../src/mcp');

const DEMO_TEXT = `Invoice No: INV-2026-041
Issued: 1 December 2026
Due Date: 31/12/2026
Total: $1,250.00 (includes 10% tax)
Questions: billing@example.com or https://example.com/invoices
Call us on +880 1712-345678`;

function usage() {
  console.log(`GX-4 — structured extraction with source grounding. No model, no API key.

Usage:
  gx4 demo                              Run the built-in invoice example
  gx4 templates                         List templates and field types
  gx4 extract <file|-> [options]        Extract fields from a text file (or stdin with -)
      --template <name>                 invoice | job | meeting | support | contact
      --schema <file.json>              Custom schema file
      --format json|csv|jsonl|html      Output format (default json)
      --out <file>                      Write output to a file
  gx4 ground <text-file> <claims.json>  Verify claimed values against the source
  gx4 evaluate <pred.json> <gold.json>  Precision / recall / F1 per field
  gx4 validate <schema.json>            Validate a custom schema
  gx4 serve [--port 4174]               Local web studio on 127.0.0.1
  gx4 mcp                               MCP stdio server for coding agents`);
}

function flag(args, name, fallback) {
  const at = args.indexOf(name);
  return at !== -1 && args[at + 1] !== undefined ? args[at + 1] : fallback;
}

function readInput(file) {
  return file === '-' ? fs.readFileSync(0, 'utf8') : fs.readFileSync(file, 'utf8');
}

function readJson(file) {
  return JSON.parse(readInput(file));
}

async function main(argv) {
  const [command, ...args] = argv;
  switch (command) {
    case 'demo': {
      console.log(JSON.stringify(core.extract(DEMO_TEXT, 'invoice'), null, 2));
      return;
    }
    case 'templates': {
      for (const t of Object.values(core.TEMPLATES)) {
        console.log(`${t.name.padEnd(9)} ${t.description}`);
        console.log(`          fields: ${t.fields.map((f) => f.name).join(', ')}`);
      }
      console.log(`\nField types: ${core.FIELD_TYPES.join(', ')}`);
      return;
    }
    case 'extract': {
      const file = args.find((a) => !a.startsWith('--') &&
        args[args.indexOf(a) - 1] === undefined || a === '-');
      const positional = args.filter((a, i) =>
        !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
      const input = positional[0] || file;
      if (!input) throw new Error('extract needs a file path (or - for stdin)');
      const text = readInput(input);
      const schemaFile = flag(args, '--schema');
      const schema = schemaFile ? readJson(schemaFile) : flag(args, '--template', 'contact');
      const result = core.extract(text, schema);
      const format = flag(args, '--format', 'json');
      let output;
      if (format === 'json') output = JSON.stringify(result, null, 2) + '\n';
      else if (format === 'csv') output = core.toCSV(result.extractions);
      else if (format === 'jsonl') output = core.toJSONL(result.extractions);
      else if (format === 'html') output = core.annotatedHTML(text, result.extractions);
      else throw new Error(`unknown format "${format}" (json, csv, jsonl, html)`);
      const out = flag(args, '--out');
      if (out) { fs.writeFileSync(out, output); console.log(`Wrote ${out}`); }
      else process.stdout.write(output);
      return;
    }
    case 'ground': {
      if (args.length < 2) throw new Error('ground needs <text-file> <claims.json>');
      const result = core.ground(readInput(args[0]), readJson(args[1]));
      console.log(JSON.stringify(result, null, 2));
      if (result.summary.ungrounded > 0) process.exitCode = 1;
      return;
    }
    case 'evaluate': {
      if (args.length < 2) throw new Error('evaluate needs <pred.json> <gold.json>');
      console.log(JSON.stringify(core.evaluate(readJson(args[0]), readJson(args[1])), null, 2));
      return;
    }
    case 'validate': {
      if (!args[0]) throw new Error('validate needs a schema file');
      const result = core.validateSchema(readJson(args[0]));
      console.log(JSON.stringify(result, null, 2));
      if (!result.ok) process.exitCode = 1;
      return;
    }
    case 'serve': {
      const port = Number(flag(args, '--port', '4174'));
      const server = await serve(port);
      console.log(`GX-4 studio at http://127.0.0.1:${server.address().port}/ (Ctrl+C to stop)`);
      return;
    }
    case 'mcp': mcp.run(); return;
    case undefined:
    case '--help':
    case '-h':
    case 'help': usage(); return;
    default:
      console.error(`Unknown command "${command}"\n`);
      usage();
      process.exitCode = 1;
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
});
