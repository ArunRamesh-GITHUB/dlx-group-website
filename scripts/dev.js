// Local server without Cloudflare tooling: node scripts/dev.js  (database in ./local, emails in the outbox only)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { d1 } from './sqlite-d1.js';
import { handle } from '../src/app.js';

const root = path.resolve(import.meta.dirname, '..'), pub = path.join(root, 'public');
fs.mkdirSync(path.join(root, 'local'), { recursive: true });
const fileEnv = fs.existsSync(path.join(root, '.dev.vars')) ? Object.fromEntries(fs.readFileSync(path.join(root, '.dev.vars'), 'utf8').split(/\r?\n/).filter(l => /^\w+=/.test(l)).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')])) : {};
const port = Number(process.env.PORT || 8788);
const env = { APP_SECRET: 'local-dev-only', SITE_URL: 'http://localhost:' + port, ENVIRONMENT: 'development', ADMIN_EMAILS: 'admin@example.test', INGEST_TOKEN: 'local-ingest-token', ...fileEnv, ...process.env, DB: d1(path.join(root, 'local', 'dev.sqlite')) };
const types = { css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', svg: 'image/svg+xml', png: 'image/png', csv: 'text/csv', txt: 'text/plain', json: 'application/json' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, env.SITE_URL);
  const file = path.join(pub, path.normalize(decodeURIComponent(url.pathname)));
  if (file.startsWith(pub + path.sep) && !path.basename(file).startsWith('_') && fs.existsSync(file) && fs.statSync(file).isFile()) { res.writeHead(200, { 'Content-Type': types[file.split('.').pop()] || 'application/octet-stream' }); return fs.createReadStream(file).pipe(res); }
  const chunks = []; for await (const c of req) chunks.push(c);
  const headers = new Headers(Object.entries(req.headers).filter(([, v]) => typeof v === 'string'));
  const r = await handle(new Request(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), env);
  const out = {}; for (const [k, v] of r.headers) if (k !== 'set-cookie') out[k] = v;
  const set = r.headers.getSetCookie(); if (set.length) out['set-cookie'] = set;
  res.writeHead(r.status, out); res.end(req.method === 'HEAD' ? undefined : Buffer.from(await r.arrayBuffer()));
}).listen(port, '127.0.0.1', () => console.log('http://localhost:' + port));
