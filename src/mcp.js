'use strict';
/* Minimal MCP stdio server (JSON-RPC 2.0, newline-delimited). Read/generate only. */
const readline = require('node:readline');
const core = require('./extract');

const TOOLS = [
  {
    name: 'extract',
    description: 'Extract structured fields from text with exact source spans. Pass a template name (invoice, job, meeting, support, contact) or a custom schema object.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        template: { type: 'string' },
        schema: { type: 'object' }
      },
      required: ['text']
    }
  },
  {
    name: 'ground',
    description: 'Verify claimed extractions against source text: exact, case-insensitive, whitespace-normalised, fuzzy, or ungrounded, with spans.',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        claims: { description: 'Array of {field, value} or object of field -> value' }
      },
      required: ['text', 'claims']
    }
  },
  {
    name: 'evaluate',
    description: 'Precision, recall and F1 per field for predicted extractions against a gold set.',
    inputSchema: {
      type: 'object',
      properties: { predicted: {}, gold: {} },
      required: ['predicted', 'gold']
    }
  },
  {
    name: 'list_templates',
    description: 'List the built-in extraction templates and field types.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'validate_schema',
    description: 'Validate a custom extraction schema and report errors and warnings.',
    inputSchema: {
      type: 'object',
      properties: { schema: { type: 'object' } },
      required: ['schema']
    }
  }
];

function callTool(name, args = {}) {
  switch (name) {
    case 'extract': return core.extract(String(args.text || ''), args.schema || args.template || 'contact');
    case 'ground': return core.ground(String(args.text || ''), args.claims);
    case 'evaluate': return core.evaluate(args.predicted, args.gold);
    case 'list_templates': return { templates: Object.values(core.TEMPLATES), fieldTypes: core.FIELD_TYPES };
    case 'validate_schema': return core.validateSchema(args.schema);
    default: throw new Error(`unknown tool "${name}"`);
  }
}

function handle(message) {
  const { id, method, params } = message;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0', id,
      result: {
        protocolVersion: (params && params.protocolVersion) || '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'gx-4', version: '1.0.0' }
      }
    };
  }
  if (method === 'notifications/initialized') return null;
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    try {
      const result = callTool(params.name, params.arguments || {});
      return {
        jsonrpc: '2.0', id,
        result: { content: [{ type: 'text', text: JSON.stringify(result, null, 2) }] }
      };
    } catch (err) {
      return {
        jsonrpc: '2.0', id,
        result: { isError: true, content: [{ type: 'text', text: err.message }] }
      };
    }
  }
  if (id === undefined) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `method not found: ${method}` } };
}

function run() {
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    const reply = handle(message);
    if (reply) process.stdout.write(JSON.stringify(reply) + '\n');
  });
}

module.exports = { TOOLS, callTool, handle, run };
if (require.main === module) run();
