'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const core = require('./extract');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8' };
const MAX_BODY = 1024 * 1024;

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) { reject(new Error('request body too large (1 MB limit)')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('request body must be JSON')); }
    });
    req.on('error', reject);
  });
}

function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    try {
      if (req.method === 'GET' && url.pathname === '/api/templates') {
        return sendJson(res, 200, {
          templates: Object.values(core.TEMPLATES).map((t) => ({
            name: t.name, description: t.description, fields: t.fields
          })),
          fieldTypes: core.FIELD_TYPES
        });
      }
      if (req.method === 'POST' && url.pathname === '/api/extract') {
        const body = await readBody(req);
        const schema = body.schema || body.template || 'contact';
        return sendJson(res, 200, core.extract(String(body.text || ''), schema));
      }
      if (req.method === 'POST' && url.pathname === '/api/ground') {
        const body = await readBody(req);
        return sendJson(res, 200, core.ground(String(body.text || ''), body.claims));
      }
      if (req.method === 'POST' && url.pathname === '/api/validate') {
        const body = await readBody(req);
        return sendJson(res, 200, core.validateSchema(body.schema));
      }
      if (req.method === 'GET') {
        const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
        if (!/^[A-Za-z0-9._-]+$/.test(name)) return sendJson(res, 404, { error: 'not found' });
        const file = path.join(PUBLIC_DIR, name);
        if (!file.startsWith(PUBLIC_DIR) || !fs.existsSync(file)) {
          return sendJson(res, 404, { error: 'not found' });
        }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
        return res.end(fs.readFileSync(file));
      }
      return sendJson(res, 405, { error: 'method not allowed' });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  });
}

function serve(port = 4174, host = '127.0.0.1') {
  const server = createServer();
  return new Promise((resolve) => {
    server.listen(port, host, () => resolve(server));
  });
}

module.exports = { createServer, serve };
