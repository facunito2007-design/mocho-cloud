'use strict';
const http = require('node:http');
const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const PORT = Number(process.env.PORT || 3000);
const API_TOKEN = process.env.MOCHO_API_TOKEN || '';
const MAX_SCRIPT = 16 * 1024;
const MAX_OUTPUT = 48 * 1024;
const TIMEOUT_MS = 20000;

function send(res, status, obj) {
  const data = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': data.length, 'cache-control': 'no-store' });
  res.end(data);
}
function authorized(req) {
  const value = req.headers.authorization || '';
  const expected = `Bearer ${API_TOKEN}`;
  const a = Buffer.from(value); const b = Buffer.from(expected);
  return API_TOKEN.length > 20 && a.length === b.length && crypto.timingSafeEqual(a, b);
}
const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') return send(res, 200, { ok: true, service: 'mocho-control-cloud' });
  if (req.method === 'GET' && req.url === '/scripts') {
    if (!authorized(req)) return send(res, 401, { error: 'Unauthorized' });
    try {
      const list = JSON.parse(fs.readFileSync(path.join(__dirname, 'scripts.json'), 'utf8'));
      const scripts = (Array.isArray(list) ? list : [])
        .filter(x => x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.code === 'string')
        .map(x => ({ id: x.id, name: x.name, code: x.code }));
      return send(res, 200, { scripts });
    } catch (e) { return send(res, 500, { error: 'scripts.json invalido o ausente' }); }
  }
  if (req.method !== 'POST' || req.url !== '/run') return send(res, 404, { error: 'Not found' });
  if (!authorized(req)) return send(res, 401, { error: 'Unauthorized' });
  let body = '';
  req.on('data', chunk => {
    body += chunk;
    if (Buffer.byteLength(body) > MAX_SCRIPT + 1024) { req.destroy(); }
  });
  req.on('end', () => {
    let input;
    try { input = JSON.parse(body); } catch { return send(res, 400, { error: 'Invalid JSON' }); }
    if (typeof input.script !== 'string' || !input.script.trim()) return send(res, 400, { error: 'script is required' });
    if (Buffer.byteLength(input.script) > MAX_SCRIPT) return send(res, 413, { error: 'Script too large (max 16 KiB)' });
    // The server runs as an unprivileged container user. Never deploy this process as root.
    execFile('/bin/sh', ['-c', input.script], { cwd: '/tmp', timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT, env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', HOME: '/tmp' } }, (err, stdout, stderr) => {
      const output = String(stdout || '').slice(0, MAX_OUTPUT);
      const error = String(stderr || '').slice(0, MAX_OUTPUT);
      if (err && err.killed) return send(res, 408, { error: 'Execution timed out', stdout: output, stderr: error });
      send(res, 200, { exitCode: err ? (Number.isInteger(err.code) ? err.code : 1) : 0, stdout: output, stderr: error });
    });
  });
});
server.listen(PORT, '0.0.0.0', () => console.log(`Møçhø Cloud listening on ${PORT}`));
